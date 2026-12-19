import crypto from 'node:crypto';
import { tx, logEvent, pick } from '../db.js';
import { AppError, toInt } from '../errors.js';
import { dateRange, isoWeekday, timeToSec, secToTime, dayOf } from '../time.js';
import { getContest, getSchedule } from './contests.js';
import { getPrizes } from './prizes.js';

// Margine fra "adesso" e il primo momento generabile per oggi: evita momenti già scaduti.
const NOW_MARGIN_SEC = 60;

/**
 * Calendario del concorso: per ogni giorno l'orario effettivo (settimanale o eccezione)
 * e i secondi ancora utilizzabili per estrarre momenti vincenti (0 per i giorni passati).
 */
export function buildDays(contest, schedule, now) {
  const weekly = new Map(schedule.weekly.map((h) => [h.weekday, h]));
  const exceptions = new Map(schedule.exceptions.map((e) => [e.date, e]));
  const today = dayOf(now);
  const nowSec = timeToSec(now.slice(11, 19));
  return dateRange(contest.start_date, contest.end_date).map((date) => {
    const weekday = isoWeekday(date);
    const exc = exceptions.get(date);
    const h = exc ?? weekly.get(weekday);
    const closed = !h || h.closed;
    const day = {
      date,
      weekday,
      closed,
      open: closed ? null : h.open_time,
      close: closed ? null : h.close_time,
      exception: exc ? { closed: exc.closed, note: exc.note } : null,
      seconds: 0,
      from: null,
      available: 0,
      past: date < today,
    };
    if (closed) return day;
    const o = timeToSec(h.open_time);
    const c = timeToSec(h.close_time);
    day.seconds = c - o;
    let from = o;
    if (date < today) from = c;
    else if (date === today) from = Math.max(o, nowSec + NOW_MARGIN_SEC);
    day.from = Math.min(from, c);
    day.available = c - day.from;
    return day;
  });
}

/** Ripartizione a resti maggiori: somma esatta, proporzionale ai pesi. */
export function apportion(total, weights) {
  const sum = weights.reduce((a, w) => a + w, 0);
  if (total === 0 || sum === 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let left = total - out.reduce((a, n) => a + n, 0);
  const order = raw.map((r, i) => [r - Math.floor(r), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let k = 0; left > 0; k++, left--) out[order[k % order.length][1]]++;
  return out;
}

/** Premi per giorno secondo la modalità: 'hours' (proporzionale alle ore di apertura) o 'equal'. */
export function allocateDays(days, total, mode) {
  const weights = days.map((d) => (d.available <= 0 ? 0 : mode === 'equal' ? 1 : d.available));
  return apportion(total, weights);
}

/**
 * Secondi vincenti all'interno di una finestra [from, to).
 * stratified: la finestra è divisa in n fasce uguali e in ognuna si estrae un secondo a caso
 *             (premi distribuiti in modo regolare lungo la giornata, ma imprevedibili).
 * uniform:    n secondi distinti estratti a caso su tutta la finestra (possono concentrarsi).
 * Il generatore è crypto.randomInt (CSPRNG).
 */
export function drawSeconds(n, from, to, method, randomInt = crypto.randomInt) {
  const span = to - from;
  if (n === 0) return [];
  if (span < n) throw new AppError(`Finestra di ${span} secondi insufficiente per ${n} premi`);
  if (method === 'uniform') {
    const set = new Set();
    while (set.size < n) set.add(from + randomInt(span));
    return [...set].sort((a, b) => a - b);
  }
  const out = [];
  for (let i = 0; i < n; i++) {
    const a = from + Math.floor((i * span) / n);
    const b = from + Math.floor(((i + 1) * span) / n);
    out.push(a + randomInt(b - a));
  }
  return out;
}

/**
 * Sequenza dei premi da assegnare ai momenti vincenti (già ordinati nel tempo), con ogni tipo di
 * premio distribuito in modo regolare su tutto il concorso: il k-esimo pezzo di un premio con
 * quantità q cade in una posizione casuale della fascia [k/q, (k+1)/q) della sequenza.
 * Così un premio raro non si concentra in pochi giorni e le sue piste si svuotano insieme alle altre.
 */
export function interleavePrizes(prizes, randomInt = crypto.randomInt) {
  const keys = [];
  for (const p of prizes) {
    for (let k = 0; k < p.quantity; k++) keys.push({ key: (k + randomInt(1_000_000) / 1_000_000) / p.quantity, id: p.id });
  }
  return keys.sort((a, b) => a.key - b.key).map((x) => x.id);
}

function loadContext(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const schedule = getSchedule(db, contest.id);
  const days = buildDays(contest, schedule, now);
  return { contest, schedule, days };
}

/** Ripartizione proposta (non ancora generata) per i giorni. */
function proposedAllocation(db, contest, days) {
  if (contest.day_mode === 'manual') {
    const manual = new Map(db.prepare('SELECT date, prizes FROM plan_days WHERE contest_id = ?').all(contest.id).map((r) => [r.date, r.prizes]));
    return days.map((d) => manual.get(d.date) ?? 0);
  }
  return allocateDays(days, contest.total_prizes, contest.day_mode);
}

function validateAllocation(contest, days, alloc) {
  const problems = [];
  const sum = alloc.reduce((a, n) => a + n, 0);
  if (sum !== contest.total_prizes) {
    problems.push(`La somma dei premi per giorno (${sum}) è diversa dal numero premi del concorso (${contest.total_prizes})`);
  }
  days.forEach((d, i) => {
    if (alloc[i] > 0 && d.available <= 0) problems.push(`${d.date}: ${alloc[i]} premi in un giorno chiuso o già passato`);
    else if (alloc[i] > d.available) problems.push(`${d.date}: ${alloc[i]} premi in ${d.available} secondi disponibili`);
  });
  if (contest.total_prizes > 0 && days.every((d) => d.available <= 0)) problems.push('Nessun giorno di apertura disponibile nel periodo del concorso');
  return problems;
}

export function getPlan(db, contestId, now) {
  const { contest, days } = loadContext(db, contestId, now);
  const generated = !!contest.plan_generated_at;
  const today = dayOf(now);
  const byDay = new Map(
    db
      .prepare(
        `SELECT substr(win_at, 1, 10) AS date, COUNT(*) AS moments, SUM(play_id IS NOT NULL) AS assigned,
                SUM(play_id IS NULL AND win_at <= ?) AS due
           FROM winning_moments WHERE contest_id = ? GROUP BY 1`,
      )
      .all(now, contest.id)
      .map((r) => [r.date, r]),
  );
  const alloc = generated ? days.map((d) => byDay.get(d.date)?.moments ?? 0) : proposedAllocation(db, contest, days);
  const prizeInfo = getPrizes(db, contest.id, now);
  const problems = generated ? [] : [...prizeInfo.problems, ...validateAllocation(contest, days, alloc)];
  const rows = days.map((d, i) => {
    const m = byDay.get(d.date);
    const assigned = m?.assigned ?? 0;
    const due = m?.due ?? 0;
    const expired = contest.rollover === 'same_day' && d.date < today ? (m?.moments ?? 0) - assigned : 0;
    return { ...d, prizes: alloc[i], assigned, due: contest.rollover === 'same_day' && d.date < today ? 0 : due, expired };
  });
  const totalsSql = `SELECT COUNT(*) AS moments, COALESCE(SUM(play_id IS NOT NULL), 0) AS assigned,
              COALESCE(SUM(play_id IS NULL AND win_at <= :now ${contest.rollover === 'same_day' ? 'AND substr(win_at,1,10) = :today' : ''}), 0) AS due,
              MIN(CASE WHEN play_id IS NULL AND win_at > :now THEN win_at END) AS next_at
         FROM winning_moments WHERE contest_id = :id`;
  const totals = db.prepare(totalsSql).get(pick(totalsSql, { now, today, id: contest.id }));
  return {
    contest,
    settings: { day_mode: contest.day_mode, intraday: contest.intraday, rollover: contest.rollover },
    generated,
    generated_at: contest.plan_generated_at,
    days: rows,
    problems,
    prize_mode: contest.prize_mode,
    prizes: prizePlanSummary(db, contest, now, prizeInfo),
    summary: {
      total_prizes: contest.total_prizes,
      allocated: alloc.reduce((a, n) => a + n, 0),
      open_days: days.filter((d) => !d.closed).length,
      available_days: days.filter((d) => d.available > 0).length,
      moments: totals.moments,
      assigned: totals.assigned,
      due: totals.due,
      expired: rows.reduce((a, r) => a + r.expired, 0),
      remaining: totals.moments - totals.assigned,
      next_at: totals.next_at,
    },
  };
}

/** Riepilogo per tipo di premio: momenti, vinti, in attesa, primo e ultimo momento. */
function prizePlanSummary(db, contest, now, prizeInfo) {
  if (contest.prize_mode !== 'multi') return [];
  const stats = new Map(
    db
      .prepare(
        `SELECT prize_id, COUNT(*) AS moments, SUM(play_id IS NOT NULL) AS won, SUM(play_id IS NULL AND win_at <= ?) AS due,
                MIN(win_at) AS first_at, MAX(win_at) AS last_at
           FROM winning_moments WHERE contest_id = ? GROUP BY prize_id`,
      )
      .all(now, contest.id)
      .map((r) => [r.prize_id, r]),
  );
  return prizeInfo.prizes.map((p) => {
    const s = stats.get(p.id) ?? { moments: 0, won: 0, due: 0, first_at: null, last_at: null };
    return { id: p.id, name: p.name, color: p.color, quantity: p.quantity, slots: p.enabled_slots, capacity: p.capacity, ...s, remaining: s.moments - s.won };
  });
}

const MODES = ['hours', 'equal', 'manual'];

export function savePlanSettings(db, contestId, input, actor, now) {
  const { contest, days } = loadContext(db, contestId, now);
  if (contest.plan_generated_at) throw new AppError('Piano già generato: annullarlo per cambiare le impostazioni', { code: 'PLAN_LOCKED' });
  const s = {
    day_mode: MODES.includes(input.day_mode) ? input.day_mode : contest.day_mode,
    intraday: ['stratified', 'uniform'].includes(input.intraday) ? input.intraday : contest.intraday,
    rollover: ['carry', 'same_day'].includes(input.rollover) ? input.rollover : contest.rollover,
  };
  tx(db, () => {
    db.prepare('UPDATE contests SET day_mode=?, intraday=?, rollover=?, updated_at=? WHERE id=?').run(s.day_mode, s.intraday, s.rollover, now, contest.id);
    if (s.day_mode === 'manual' && input.days && typeof input.days === 'object') {
      const valid = new Set(days.map((d) => d.date));
      db.prepare('DELETE FROM plan_days WHERE contest_id = ?').run(contest.id);
      const ins = db.prepare('INSERT INTO plan_days (contest_id, date, prizes) VALUES (?, ?, ?)');
      for (const [date, n] of Object.entries(input.days)) {
        if (!valid.has(date)) throw new AppError(`Il giorno ${date} non fa parte del concorso`);
        const v = toInt(n, { min: 0, max: 1_000_000, field: `Premi del ${date}` });
        if (v > 0) ins.run(contest.id, date, v);
      }
    }
  });
  return getPlan(db, contest.id, now);
}

export function generatePlan(db, contestId, actor, now, randomInt = crypto.randomInt) {
  return tx(db, () => {
    const { contest, days } = loadContext(db, contestId, now);
    if (contest.plan_generated_at) throw new AppError('Il piano vincite è già stato generato', { code: 'PLAN_LOCKED' });
    if (contest.end_date < dayOf(now)) throw new AppError('Il concorso è già concluso');
    if (contest.total_prizes === 0) throw new AppError('Il numero premi del concorso è 0');
    const alloc = proposedAllocation(db, contest, days);
    const prizeInfo = getPrizes(db, contest.id, now);
    const problems = [...prizeInfo.problems, ...validateAllocation(contest, days, alloc)];
    if (problems.length) throw new AppError(problems[0], { details: problems });
    const moments = [];
    days.forEach((d, i) => {
      for (const sec of drawSeconds(alloc[i], d.from, d.from + d.available, contest.intraday, randomInt)) moments.push(`${d.date} ${secToTime(sec)}`);
    });
    moments.sort();
    const prizeSeq = contest.prize_mode === 'multi' ? interleavePrizes(prizeInfo.prizes, randomInt) : null;
    const ins = db.prepare('INSERT INTO winning_moments (contest_id, win_at, prize_id) VALUES (?, ?, ?)');
    moments.forEach((t, i) => ins.run(contest.id, t, prizeSeq ? prizeSeq[i] : null));
    db.prepare('UPDATE contests SET plan_generated_at = ?, updated_at = ? WHERE id = ?').run(now, now, contest.id);
    logEvent(
      db,
      {
        type: 'plan.generated',
        actor,
        contestId: contest.id,
        message: `Piano vincite generato: ${contest.total_prizes} momenti (giorni: ${contest.day_mode}, giornata: ${contest.intraday}, non assegnati: ${contest.rollover}${prizeSeq ? `, ${prizeInfo.prizes.length} tipi di premio` : ', premio unico'})`,
        data: {
          total: contest.total_prizes,
          day_mode: contest.day_mode,
          intraday: contest.intraday,
          rollover: contest.rollover,
          prizes: prizeSeq ? prizeInfo.prizes.map((p) => ({ id: p.id, name: p.name, quantity: p.quantity })) : null,
        },
      },
      now,
    );
    return getPlan(db, contest.id, now);
  });
}

export function resetPlan(db, contestId, actor, now) {
  return tx(db, () => {
    const contest = getContest(db, contestId, now);
    if (!contest.plan_generated_at) throw new AppError('Il piano non è ancora stato generato');
    const assigned = db.prepare('SELECT COUNT(*) AS n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL').get(contest.id).n;
    if (assigned > 0) throw new AppError(`Impossibile annullare: ${assigned} premi sono già stati vinti`, { code: 'PLAN_IN_USE' });
    const n = db.prepare('DELETE FROM winning_moments WHERE contest_id = ?').run(contest.id).changes;
    db.prepare('UPDATE contests SET plan_generated_at = NULL, updated_at = ? WHERE id = ?').run(now, contest.id);
    logEvent(db, { type: 'plan.reset', actor, contestId: contest.id, level: 'warn', message: `Piano vincite annullato (${n} momenti eliminati)` }, now);
    return getPlan(db, contest.id, now);
  });
}

/**
 * Nuovo piano per i premi non ancora vinti, da adesso alla fine del concorso, con le regole attuali.
 * Le giocate e i momenti già vinti restano; i momenti non vinti (anche quelli scaduti) vengono sostituiti.
 * Con la ripartizione manuale, i premi rimasti seguono le proporzioni impostate per i giorni futuri.
 */
export function replanRemaining(db, contestId, actor, now, randomInt = crypto.randomInt) {
  const { contest, days } = loadContext(db, contestId, now);
  if (!contest.plan_generated_at) throw new AppError('Il piano vincite non è ancora stato generato');
  const won = db.prepare('SELECT COUNT(*) AS n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL').get(contest.id).n;
  const remaining = contest.total_prizes - won;
  if (remaining <= 0) throw new AppError('Tutti i premi del concorso sono già stati vinti');
  if (days.every((d) => d.available <= 0)) throw new AppError('Nessun orario di apertura rimasto fino alla fine del concorso');
  let alloc;
  if (contest.day_mode === 'manual') {
    const manual = new Map(db.prepare('SELECT date, prizes FROM plan_days WHERE contest_id = ?').all(contest.id).map((r) => [r.date, r.prizes]));
    const weights = days.map((d) => (d.available > 0 ? manual.get(d.date) ?? 0 : 0));
    alloc = weights.some((w) => w > 0) ? apportion(remaining, weights) : allocateDays(days, remaining, 'hours');
  } else {
    alloc = allocateDays(days, remaining, contest.day_mode);
  }
  days.forEach((d, i) => {
    if (alloc[i] > d.available) throw new AppError(`${d.date}: ${alloc[i]} premi in ${d.available} secondi disponibili`);
  });
  let prizeSeq = null;
  if (contest.prize_mode === 'multi') {
    const wonBy = new Map(
      db.prepare('SELECT prize_id, COUNT(*) AS n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL GROUP BY prize_id').all(contest.id).map((r) => [r.prize_id, r.n]),
    );
    const left = getPrizes(db, contest.id, now).prizes.map((p) => ({ ...p, quantity: Math.max(0, p.quantity - (wonBy.get(p.id) ?? 0)) }));
    prizeSeq = interleavePrizes(left, randomInt);
    if (prizeSeq.length !== remaining) throw new AppError(`I premi rimasti per tipo (${prizeSeq.length}) non corrispondono ai premi da assegnare (${remaining})`);
  }
  const removed = db.prepare('DELETE FROM winning_moments WHERE contest_id = ? AND play_id IS NULL').run(contest.id).changes;
  const moments = [];
  days.forEach((d, i) => {
    for (const sec of drawSeconds(alloc[i], d.from, d.from + d.available, contest.intraday, randomInt)) moments.push(`${d.date} ${secToTime(sec)}`);
  });
  moments.sort();
  const ins = db.prepare('INSERT INTO winning_moments (contest_id, win_at, prize_id) VALUES (?, ?, ?)');
  moments.forEach((t, i) => ins.run(contest.id, t, prizeSeq ? prizeSeq[i] : null));
  db.prepare('UPDATE contests SET updated_at = ? WHERE id = ?').run(now, contest.id);
  const first = moments[0];
  return {
    message: `Piano ripianificato: ${won} premi già vinti restano, ${remaining} premi ridistribuiti da ${first ? `${first.slice(8, 10)}/${first.slice(5, 7)}/${first.slice(0, 4)} ${first.slice(11, 16)}` : '—'} alla fine del concorso (${removed} momenti non vinti sostituiti)`,
    data: { won, remaining, removed, from: now },
  };
}

/** Elenco momenti con stato: won (assegnato), due (scaduto, in attesa di giocata), expired, future. */
export function listMoments(db, contestId, { page = 1, pageSize = 50, status = '', date = '' }, now) {
  const contest = getContest(db, contestId, now);
  const today = dayOf(now);
  const sameDay = contest.rollover === 'same_day';
  const statusExpr = `CASE WHEN m.play_id IS NOT NULL THEN 'won'
      WHEN ${sameDay ? "substr(m.win_at,1,10) < :today" : '0'} THEN 'expired'
      WHEN m.win_at <= :now THEN 'due' ELSE 'future' END`;
  const where = ['m.contest_id = :id'];
  if (date) where.push('substr(m.win_at,1,10) = :date');
  if (status) where.push(`(${statusExpr}) = :status`);
  const params = { id: contest.id, now, today, date, status };
  const countSql = `SELECT COUNT(*) AS n FROM winning_moments m WHERE ${where.join(' AND ')}`;
  const total = db.prepare(countSql).get(pick(countSql, params)).n;
  const size = Math.min(Math.max(Number(pageSize) || 50, 10), 500);
  const p = Math.max(Number(page) || 1, 1);
  const rowsSql = `SELECT m.id, m.win_at, m.play_id, m.assigned_at, ${statusExpr} AS status, p.code, p.delivery, p.slot_code, z.name AS prize
         FROM winning_moments m LEFT JOIN plays p ON p.id = m.play_id LEFT JOIN prizes z ON z.id = m.prize_id
        WHERE ${where.join(' AND ')} ORDER BY m.win_at, m.id LIMIT :limit OFFSET :offset`;
  const rows = db.prepare(rowsSql).all(pick(rowsSql, { ...params, limit: size, offset: (p - 1) * size }));
  return { total, page: p, pageSize: size, rows };
}

export function exportMoments(db, contestId) {
  return db
    .prepare(
      `SELECT m.id, m.win_at, m.assigned_at, m.play_id, p.code, p.slot_code, p.delivery, z.name AS prize
         FROM winning_moments m LEFT JOIN plays p ON p.id = m.play_id LEFT JOIN prizes z ON z.id = m.prize_id
        WHERE m.contest_id = ? ORDER BY m.win_at, m.id`,
    )
    .all(Number(contestId));
}
