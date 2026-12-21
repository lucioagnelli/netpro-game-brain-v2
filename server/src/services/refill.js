import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { dayOf, secToTime, dateRange } from '../time.js';
import { getContest } from './contests.js';
import { getMachine } from './machine.js';
import { getPlan } from './plan.js';
import { getPrizes } from './prizes.js';
import { autoLoads } from './autoload.js';

export const KINDS = { load: 'Carico iniziale', refill: 'Refill', adjust: 'Rettifica' };

/**
 * Simula l'erogazione dei premi nel tempo e calcola quando serve un refill.
 *
 * events:    istanti (ordinati) in cui verrà erogato un premio
 * stock:     pezzi presenti nella macchina all'inizio della simulazione
 * capacity:  capienza della macchina (piste attive)
 * threshold: refill quando dopo un'erogazione restano <= threshold pezzi (0 = a macchina vuota)
 * startAt:   istante di inizio (per un refill necessario subito)
 *
 * Il refill riempie la macchina fino alla capienza, senza superare i premi ancora da erogare.
 * Per ogni refill: trigger_at = quando la scorta scende alla soglia (momento consigliato),
 * deadline_at = l'erogazione che troverebbe la macchina vuota (il refill va fatto prima).
 */
export function simulateRefills({ events, stock, capacity, threshold, startAt }) {
  const visits = [];
  const days = new Map();
  const day = (d) => {
    if (!days.has(d)) days.set(d, { date: d, dispensed: 0, refilled: 0, visits: 0, stock_end: null });
    return days.get(d);
  };
  let s = Math.max(0, stock);
  let shortage = 0;

  const maybeRefill = (next, at, atStart = false) => {
    const remaining = events.length - next;
    if (capacity <= 0 || remaining <= s || s > threshold) return;
    const quantity = Math.min(capacity - s, remaining - s);
    if (quantity <= 0) return;
    visits.push({
      n: visits.length + 1,
      trigger_at: at,
      deadline_at: events[next + s] ?? null,
      // Urgente: la scorta è già sotto soglia adesso, non in un momento futuro.
      urgent: atStart,
      stock_before: s,
      quantity,
      stock_after: s + quantity,
      remaining_after: remaining - s - quantity,
    });
    s += quantity;
    const d = day(dayOf(at));
    d.refilled += quantity;
    d.visits++;
  };

  maybeRefill(0, startAt, true);
  events.forEach((t, i) => {
    if (s === 0) shortage++;
    else s--;
    const d = day(dayOf(t));
    d.dispensed++;
    maybeRefill(i + 1, t);
    d.stock_end = s;
  });
  return { visits, days, shortage, finalStock: s };
}

/**
 * Istanti futuri di erogazione: dal piano (momenti non ancora vinti, con il loro premio) oppure,
 * se il piano non è generato, una stima con i premi del giorno distribuiti nell'orario di apertura.
 */
function demandEvents(db, contest, now, prizes) {
  const plan = getPlan(db, contest.id, now);
  if (plan.generated) {
    const sameDay = contest.rollover === 'same_day';
    const rows = db
      .prepare('SELECT win_at, prize_id FROM winning_moments WHERE contest_id = ? AND play_id IS NULL ORDER BY win_at, id')
      .all(contest.id)
      .filter((r) => !(sameDay && dayOf(r.win_at) < dayOf(now)))
      // I momenti già scaduti verranno vinti dalla prossima giocata: contano come erogazioni immediate.
      .map((r) => ({ at: r.win_at < now ? now : r.win_at, prize_id: r.prize_id }));
    return { basis: 'plan', events: rows, plan };
  }
  const times = [];
  for (const d of plan.days) {
    for (let i = 0; i < d.prizes; i++) times.push(`${d.date} ${secToTime(d.from + Math.floor(((i + 0.5) * d.available) / d.prizes))}`);
  }
  // Stima del premio di ogni istante: ogni premio distribuito in modo regolare sulla sequenza.
  const prizeAt = new Array(times.length).fill(null);
  if (contest.prize_mode === 'multi' && times.length) {
    const keys = [];
    for (const p of prizes) for (let k = 0; k < p.quantity; k++) keys.push({ key: (k + 0.5) / p.quantity, id: p.id });
    keys.sort((x, y) => x.key - y.key).forEach((k, i) => i < prizeAt.length && (prizeAt[i] = k.id));
  }
  return { basis: 'estimate', events: times.map((at, i) => ({ at, prize_id: prizeAt[i] })), plan };
}

/**
 * Previsione per un gruppo di piste (tutta la macchina con il premio unico, oppure le piste di un premio).
 * Restituisce scorta, visite di refill, andamento giornaliero e avvisi.
 */
function forecastGroup(db, contest, now, { capacity, slots, events, loadsSql, loadsArgs, dispensedSql, dispensedArgs, total, unitLabel, auto }) {
  // Refill secondo il piano: i carichi sono quelli automatici del gruppo, non quelli registrati.
  const loads = auto ?? db.prepare(loadsSql).all(...loadsArgs);
  const loaded = loads.reduce((a, l) => a + l.quantity, 0);
  // Per la scorta contano solo i premi usciti dopo la prima registrazione di carico:
  // chi inizia a registrare a concorso avviato inserisce come primo carico i pezzi presenti in quel momento.
  const since = loads[0]?.at ?? '';
  const dispensed = db.prepare(dispensedSql).get(...dispensedArgs, '').n;
  const dispensedSinceLoad = db.prepare(dispensedSql).get(...dispensedArgs, since).n;

  const thresholdPieces = contest.refill_mode === 'empty' ? 0 : contest.refill_unit === 'slot' ? contest.refill_threshold * slots : contest.refill_threshold;
  const warnings = [];
  if (capacity <= 0) warnings.push(`${unitLabel}: nessuna pista attiva con capienza.`);
  if (thresholdPieces >= capacity && capacity > 0) {
    warnings.push(`${unitLabel}: la soglia (${thresholdPieces} pezzi) non è inferiore alla capienza (${capacity}), ogni erogazione richiederebbe un refill.`);
  }

  const started = contest.start_date <= dayOf(now);
  // Prima dell'inizio, con il refill secondo il piano, il carico iniziale è ancora da fare: si mostra come tale.
  const tracked = loads.length > 0 && !(auto && !started);
  let stock;
  let initialLoad = null;
  let assumedFull = false;
  if (tracked) {
    stock = loaded - dispensedSinceLoad;
    if (stock < 0) warnings.push(`${unitLabel}: la scorta calcolata è negativa (${stock}), registra una rettifica con il conteggio reale dei pezzi.`);
  } else if (dispensed === 0 && !started) {
    // Concorso non iniziato: il primo intervento è il carico iniziale.
    initialLoad = { quantity: Math.min(capacity, events.length), before: contest.start_date };
    stock = initialLoad.quantity;
  } else {
    stock = Math.min(capacity, total) - dispensed;
    assumedFull = true;
  }

  const effectiveThreshold = capacity > 0 ? Math.min(thresholdPieces, capacity - 1) : 0;
  const times = events.map((e) => e.at);
  const sim = simulateRefills({ events: times, stock, capacity, threshold: effectiveThreshold, startAt: started ? now : `${contest.start_date} 00:00:00` });
  if (sim.shortage > 0) warnings.push(`${unitLabel}: ${sim.shortage} premi non potrebbero essere erogati per mancanza di scorta.`);

  const today = dayOf(now);
  let running = Math.max(0, stock);
  const timeline = dateRange(started ? today : contest.start_date, contest.end_date).map((date) => {
    const d = sim.days.get(date) ?? { date, dispensed: 0, refilled: 0, visits: 0, stock_end: null };
    running = d.stock_end ?? running;
    return { date, dispensed: d.dispensed, refilled: d.refilled, visits: d.visits, stock_end: running };
  });

  return {
    capacity,
    slots,
    threshold_pieces: thresholdPieces,
    tracked,
    assumed_full: assumedFull,
    stock: Math.max(0, stock),
    loaded,
    dispensed,
    dispensed_since_load: dispensedSinceLoad,
    to_dispense: events.length,
    initial_load: initialLoad,
    visits: sim.visits,
    refill_count: sim.visits.length,
    refill_pieces: sim.visits.reduce((a, v) => a + v.quantity, 0),
    min_refills: capacity > 0 ? Math.max(0, Math.ceil(total / capacity) - 1) : null,
    next_visit: sim.visits[0] ?? null,
    suggested_load: Math.max(0, Math.min(capacity - Math.max(0, stock), events.length - Math.max(0, stock))),
    timeline,
    warnings,
  };
}

const UNTRACKED = (what) => `Nessun carico registrato: si assume che ${what} all'inizio del concorso. Registra i carichi per una previsione precisa.`;

const WIN_SQL = "SELECT COUNT(*) AS n FROM plays p WHERE p.contest_id = ? AND p.result = 'win' AND COALESCE(p.delivery, '') != 'failed' AND p.played_at >= ?";
const WIN_PRIZE_SQL = `SELECT COUNT(*) AS n FROM plays p JOIN winning_moments m ON m.id = p.moment_id
   WHERE p.contest_id = ? AND m.prize_id = ? AND p.result = 'win' AND COALESCE(p.delivery, '') != 'failed' AND p.played_at >= ?`;

export function getRefill(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const machine = getMachine(db);
  const prizeInfo = getPrizes(db, contest.id, now);
  const { basis, events, plan } = demandEvents(db, contest, now, prizeInfo.prizes);
  const auto = contest.auto_refill ? autoLoads(db, contest) : null;
  const prizeName = new Map(prizeInfo.prizes.map((p) => [p.id, p.name]));
  const allLoads = auto
    ? auto.filter((l) => l.at <= now).map((l) => ({ ...l, actor: 'automatico', prize: l.prize_id ? (prizeName.get(l.prize_id) ?? null) : null }))
    : db.prepare('SELECT l.*, z.name AS prize FROM stock_loads l LEFT JOIN prizes z ON z.id = l.prize_id WHERE l.contest_id = ? ORDER BY l.at, l.id').all(contest.id);
  const common = {
    settings: { refill_mode: contest.refill_mode, refill_threshold: contest.refill_threshold, refill_unit: contest.refill_unit, auto_refill: !!contest.auto_refill },
    auto_refill: !!contest.auto_refill,
    prize_mode: contest.prize_mode,
    basis,
    plan_generated: plan.generated,
    loads: allLoads.slice().reverse(),
  };

  if (contest.prize_mode !== 'multi') {
    const g = forecastGroup(db, contest, now, {
      capacity: machine.summary.capacity,
      slots: machine.summary.enabled,
      events,
      loadsSql: 'SELECT * FROM stock_loads WHERE contest_id = ? ORDER BY at, id',
      loadsArgs: [contest.id],
      dispensedSql: WIN_SQL,
      dispensedArgs: [contest.id],
      total: contest.total_prizes,
      unitLabel: 'Macchina',
      auto,
    });
    if (g.assumed_full) g.warnings.push(UNTRACKED('la macchina sia stata riempita'));
    return { ...common, ...g, machine: { capacity: g.capacity, slots: g.slots, name: machine.name }, groups: [] };
  }

  // Premi diversi per pista: una previsione per premio, poi il riepilogo complessivo.
  const groups = prizeInfo.prizes.map((p) => ({
    prize: { id: p.id, name: p.name, color: p.color, quantity: p.quantity, slot_codes: p.slot_codes },
    ...forecastGroup(db, contest, now, {
      capacity: p.capacity,
      slots: p.enabled_slots,
      events: events.filter((e) => e.prize_id === p.id),
      loadsSql: 'SELECT * FROM stock_loads WHERE contest_id = ? AND prize_id = ? ORDER BY at, id',
      loadsArgs: [contest.id, p.id],
      dispensedSql: WIN_PRIZE_SQL,
      dispensedArgs: [contest.id, p.id],
      total: p.quantity,
      unitLabel: p.name,
      auto: auto ? auto.filter((l) => l.prize_id === p.id) : undefined,
    }),
  }));
  const sum = (k) => groups.reduce((a, g) => a + (g[k] ?? 0), 0);
  const visits = groups
    .flatMap((g) => g.visits.map((v) => ({ ...v, prize: g.prize.name, prize_id: g.prize.id, color: g.prize.color })))
    .sort((a, b) => a.trigger_at.localeCompare(b.trigger_at) || a.prize.localeCompare(b.prize))
    .map((v, i) => ({ ...v, n: i + 1 }));
  const byDate = new Map();
  for (const g of groups) {
    for (const d of g.timeline) {
      const t = byDate.get(d.date) ?? { date: d.date, dispensed: 0, refilled: 0, visits: 0, stock_end: 0 };
      t.dispensed += d.dispensed;
      t.refilled += d.refilled;
      t.visits += d.visits;
      t.stock_end += d.stock_end;
      byDate.set(d.date, t);
    }
  }
  const initial = groups.filter((g) => g.initial_load);
  const capacity = sum('capacity');
  return {
    ...common,
    machine: { capacity, slots: sum('slots'), name: machine.name },
    threshold_pieces: sum('threshold_pieces'),
    tracked: groups.some((g) => g.tracked),
    stock: sum('stock'),
    loaded: sum('loaded'),
    dispensed: sum('dispensed'),
    dispensed_since_load: sum('dispensed_since_load'),
    to_dispense: sum('to_dispense'),
    initial_load: initial.length ? { quantity: initial.reduce((a, g) => a + g.initial_load.quantity, 0), before: contest.start_date } : null,
    visits,
    refill_count: visits.length,
    refill_pieces: visits.reduce((a, v) => a + v.quantity, 0),
    min_refills: null,
    next_visit: visits[0] ?? null,
    suggested_load: sum('suggested_load'),
    timeline: [...byDate.values()].sort((a, b) => a.date.localeCompare(b.date)),
    warnings: [
      ...prizeInfo.problems,
      ...groups.flatMap((g) => g.warnings),
      ...(groups.some((g) => g.assumed_full)
        ? [
            UNTRACKED(
              `le piste di ${groups
                .filter((g) => g.assumed_full)
                .map((g) => g.prize.name)
                .join(', ')} siano state riempite`,
            ),
          ]
        : []),
    ],
    groups,
  };
}

export function saveRefillSettings(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  const mode = input.refill_mode === 'threshold' ? 'threshold' : 'empty';
  const unit = input.refill_unit === 'slot' ? 'slot' : 'machine';
  const threshold = mode === 'threshold' ? toInt(input.refill_threshold, { min: 1, max: 99_999, field: 'Soglia di refill' }) : 0;
  if (mode === 'threshold') {
    const m = getMachine(db).summary;
    const pieces = unit === 'slot' ? threshold * m.enabled : threshold;
    if (
      unit === 'slot' &&
      m.enabled &&
      threshold >=
        Math.max(
          ...getMachine(db)
            .slots.filter((s) => s.enabled)
            .map((s) => s.capacity),
        )
    ) {
      throw new AppError('La soglia per pista deve essere inferiore alla capienza delle piste');
    }
    if (pieces >= m.capacity) throw new AppError(`La soglia (${pieces} pezzi) deve essere inferiore alla capienza della macchina (${m.capacity})`);
  }
  const auto = input.auto_refill === undefined ? (contest.auto_refill ? 1 : 0) : input.auto_refill ? 1 : 0;
  tx(db, () => {
    db.prepare('UPDATE contests SET refill_mode = ?, refill_threshold = ?, refill_unit = ?, auto_refill = ?, updated_at = ? WHERE id = ?').run(
      mode,
      threshold,
      unit,
      auto,
      now,
      contest.id,
    );
    const label = mode === 'empty' ? 'a macchina vuota' : `sotto ${threshold} pezzi ${unit === 'slot' ? 'per pista' : 'nella macchina'}`;
    logEvent(db, { type: 'refill.settings', actor, contestId: contest.id, message: `Regola di refill: ${label}` }, now);
    if (auto !== (contest.auto_refill ? 1 : 0)) {
      logEvent(
        db,
        {
          type: 'refill.auto',
          actor,
          contestId: contest.id,
          level: 'warn',
          message: auto
            ? 'Refill secondo il piano: carico iniziale e refill considerati automaticamente, senza registrazione'
            : 'Refill secondo il piano disattivato: le scorte si basano di nuovo sui carichi registrati',
        },
        now,
      );
    }
  });
  return getRefill(db, contest.id, now);
}

export function addStockLoad(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  if (contest.auto_refill) throw new AppError('Il concorso usa il refill secondo il piano: i carichi non vanno registrati', { code: 'AUTO_REFILL' });
  const kind = KINDS[input.kind] ? input.kind : null;
  if (!kind) throw new AppError('Tipo di carico non valido');
  const quantity = toInt(input.quantity, { min: -99_999, max: 99_999, field: 'Quantità' });
  if (quantity === 0) throw new AppError('La quantità non può essere 0');
  if (kind !== 'adjust' && quantity < 0) throw new AppError('Per togliere pezzi usa una rettifica');
  const current = getRefill(db, contest.id, now);
  let prizeId = null;
  let group = current;
  let label = 'la macchina';
  if (contest.prize_mode === 'multi') {
    group = current.groups.find((g) => g.prize.id === Number(input.prize_id));
    if (!group) throw new AppError('Indicare il premio caricato');
    prizeId = group.prize.id;
    label = `le piste di "${group.prize.name}"`;
  }
  const after = (group.tracked ? group.stock : 0) + quantity;
  const capacity = group.capacity ?? group.machine?.capacity;
  if (after > capacity) throw new AppError(`Dopo il carico ${label} avrebbero ${after} pezzi, oltre la capienza di ${capacity}`);
  if (after < 0) throw new AppError(`La scorta risulterebbe negativa (${after})`);
  return tx(db, () => {
    db.prepare('INSERT INTO stock_loads (contest_id, at, kind, quantity, note, actor, prize_id) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      contest.id,
      now,
      kind,
      quantity,
      str(input.note, 200),
      actor,
      prizeId,
    );
    const what = prizeId ? ` di "${group.prize.name}"` : '';
    logEvent(db, { type: 'stock.load', actor, contestId: contest.id, message: `${KINDS[kind]}${what}: ${quantity > 0 ? '+' : ''}${quantity} pezzi (scorta ${after})` }, now);
    return getRefill(db, contest.id, now);
  });
}

export function deleteStockLoad(db, contestId, loadId, actor, now) {
  const contest = getContest(db, contestId, now);
  return tx(db, () => {
    const l = db.prepare('SELECT * FROM stock_loads WHERE id = ? AND contest_id = ?').get(Number(loadId), contest.id);
    if (!l) throw notFound('Carico');
    db.prepare('DELETE FROM stock_loads WHERE id = ?').run(l.id);
    logEvent(
      db,
      { type: 'stock.deleted', actor, contestId: contest.id, level: 'warn', message: `Eliminata registrazione ${KINDS[l.kind].toLowerCase()} del ${l.at} (${l.quantity} pezzi)` },
      now,
    );
    return getRefill(db, contest.id, now);
  });
}
