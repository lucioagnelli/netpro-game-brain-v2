import { AppError } from '../errors.js';
import { timeToSec, secToTime, dayOf } from '../time.js';
import { getContest, getSchedule } from './contests.js';
import { getMachine } from './machine.js';
import { buildDays } from './plan.js';
import { chooseSlot } from './slotstock.js';

/**
 * Simulatore del concorso: ripercorre il concorso dal primo all'ultimo giorno senza toccare nulla
 * (nessuna giocata, nessun codice, nessuna erogazione). Usa il piano vincite generato, le piste e la
 * regola di refill del concorso, e sceglie le piste come la macchina vera (chooseSlot).
 *
 * Ipotesi che il concorso non contiene (parametri della simulazione):
 *  - traffic: 'instant' = ogni momento vincente viene giocato appena scatta;
 *             'plays'   = plays_per_day giocate al giorno, a orari casuali nell'orario di apertura
 *                         (giornate più lunghe ricevono più giocate): un momento è vinto dalla prima
 *                         giocata successiva, con la regola dei momenti non giocati del concorso;
 *  - refill:  'plan'    = l'operatore interviene appena la scorta scende alla soglia (come il calendario);
 *             'delay'   = interviene dopo refill_delay_min minuti (solo a centro aperto);
 *             'morning' = passa una volta al giorno, all'apertura, se la scorta è alla soglia o sotto;
 *  - seed:    estrazione casuale riproducibile (piste e orari delle giocate).
 *
 * La linea del tempo (x) conta solo i secondi di apertura: le notti e i giorni di chiusura non occupano spazio.
 */

/** Generatore pseudo-casuale riproducibile (mulberry32). */
function rng(seed) {
  let a = seed >>> 0 || 1;
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n) => Math.floor(next() * n) };
}

const TRAFFIC = ['instant', 'plays'];
const REFILL = ['plan', 'delay', 'morning'];

function readParams(input) {
  const traffic = TRAFFIC.includes(input?.traffic) ? input.traffic : 'instant';
  const refill = REFILL.includes(input?.refill) ? input.refill : 'plan';
  const playsPerDay = Math.trunc(Number(input?.plays_per_day ?? 300));
  const delay = Math.trunc(Number(input?.refill_delay_min ?? 60));
  if (traffic === 'plays' && !(playsPerDay >= 1 && playsPerDay <= 20000)) throw new AppError('Giocate al giorno: da 1 a 20.000');
  if (refill === 'delay' && !(delay >= 1 && delay <= 1440)) throw new AppError('Ritardo del refill: da 1 a 1.440 minuti');
  const seed = Math.trunc(Number(input?.seed)) || 1;
  return { traffic, refill, plays_per_day: playsPerDay, refill_delay_min: delay, seed };
}

export function simulateContest(db, contestId, input, now) {
  const p = readParams(input);
  const contest = getContest(db, contestId, now);
  const moments = db.prepare('SELECT id, win_at, prize_id FROM winning_moments WHERE contest_id = ? ORDER BY win_at, id').all(contest.id);
  if (moments.length === 0) throw new AppError('Genera prima il piano vincite: la simulazione segue i momenti vincenti del piano', { status: 409, code: 'NO_PLAN' });
  const r = rng(p.seed);
  const machine = getMachine(db);
  const multi = contest.prize_mode === 'multi';

  // ---------- Calendario: giorni di apertura sulla linea del tempo ----------
  // buildDays con un "adesso" nel passato: tutti i giorni sono interi.
  const cal = buildDays(contest, getSchedule(db, contest.id), '0000-01-01 00:00:00');
  let x = 0;
  const days = cal.map((d) => {
    const o = d.closed ? 0 : timeToSec(d.open);
    const c = d.closed ? 0 : timeToSec(d.close);
    const day = { date: d.date, closed: d.closed, open: d.open, close: d.close, o, c, x0: x, x1: x + (c - o) };
    x = day.x1;
    return day;
  });
  const totalX = x;
  const dayIdx = new Map(days.map((d, i) => [d.date, i]));
  /** Istante → posizione sulla linea del tempo (dentro l'orario di apertura). */
  const toX = (ts) => {
    const d = days[dayIdx.get(dayOf(ts))];
    if (!d) return ts < `${days[0].date}` ? 0 : totalX;
    const sec = Math.min(d.c, Math.max(d.o, timeToSec(ts.slice(11, 19))));
    return d.x0 + (sec - d.o);
  };
  const ts = (d, sec) => `${d.date} ${secToTime(sec)}`;
  /** Primo istante di apertura da `t` in poi (stesso giorno se aperto, altrimenti apertura successiva). */
  const nextOpen = (t, sameDayOk = true) => {
    let i = dayIdx.get(dayOf(t)) ?? 0;
    const sec = timeToSec(t.slice(11, 19));
    if (sameDayOk && days[i] && !days[i].closed && sec < days[i].c) return ts(days[i], Math.max(sec, days[i].o));
    for (i += 1; i < days.length; i++) if (!days[i].closed && days[i].c > days[i].o) return ts(days[i], days[i].o);
    return null; // concorso finito
  };
  const addMin = (t, min) => {
    const d = days[dayIdx.get(dayOf(t))];
    const sec = timeToSec(t.slice(11, 19)) + min * 60;
    if (d && sec < d.c) return ts(d, sec);
    // Oltre la chiusura: i minuti restanti continuano dall'apertura successiva.
    const left = d ? sec - d.c : 0;
    let n = nextOpen(t, false);
    let rest = left;
    while (n) {
      const nd = days[dayIdx.get(dayOf(n))];
      if (nd.o + rest < nd.c) return ts(nd, nd.o + rest);
      rest -= nd.c - nd.o;
      n = nextOpen(n, false);
    }
    return null;
  };

  // ---------- Piste e gruppi (macchina intera o piste di ogni premio) ----------
  const prizeOf = new Map(
    multi
      ? db
          .prepare('SELECT ps.row_idx, ps.col_idx, p.id, p.name, p.color FROM prize_slots ps JOIN prizes p ON p.id = ps.prize_id WHERE ps.contest_id = ?')
          .all(contest.id)
          .map((x) => [`${x.row_idx}-${x.col_idx}`, { id: x.id, name: x.name, color: x.color }])
      : [],
  );
  const slots = machine.slots.map((s) => {
    const prize = multi ? (prizeOf.get(`${s.row_idx}-${s.col_idx}`) ?? null) : null;
    const used = !!(s.enabled && s.capacity > 0 && (!multi || prize));
    return { id: s.id, code: s.code, row_idx: s.row_idx, col_idx: s.col_idx, capacity: s.capacity, enabled: !!s.enabled, used, prize, stock: used ? 0 : null, vend_seq: 0 };
  });
  const keyOf = (prizeId) => (multi ? String(prizeId) : 'all');
  const prizeNames = new Map(
    db
      .prepare('SELECT id, name FROM prizes WHERE contest_id = ?')
      .all(contest.id)
      .map((x) => [x.id, x.name]),
  );
  const groups = new Map();
  const group = (k) => {
    if (!groups.has(k)) {
      groups.set(k, { key: k, prize: k === 'all' ? null : (prizeNames.get(Number(k)) ?? null), slots: [], capacity: 0, total: 0, given: 0, pending: null, threshold: 0 });
    }
    return groups.get(k);
  };
  for (const s of slots) {
    if (!s.used) continue;
    const g = group(keyOf(s.prize?.id));
    g.slots.push(s);
    g.capacity += s.capacity;
  }
  for (const m of moments) group(keyOf(m.prize_id)).total++;
  for (const g of groups.values()) {
    const t = contest.refill_mode === 'empty' ? 0 : contest.refill_unit === 'slot' ? contest.refill_threshold * g.slots.length : contest.refill_threshold;
    g.threshold = g.capacity > 0 ? Math.min(t, g.capacity - 1) : 0;
  }
  const stockOf = (g) => g.slots.reduce((a, s) => a + s.stock, 0);
  const machineStock = () => slots.reduce((a, s) => a + (s.stock ?? 0), 0);

  const events = [];
  const daily = new Map(days.map((d) => [d.date, { date: d.date, closed: d.closed, plays: 0, losing: 0, wins: 0, empty: 0, lost: 0, refills: 0, pieces: 0, stock_end: null }]));
  const dayRow = (t) => daily.get(dayOf(t));

  /** Carico: un pezzo alla volta nella pista con più spazio libero (come chi riempie la macchina). */
  const load = (g, t, kind) => {
    const stock = stockOf(g);
    const q = Math.min(g.capacity - stock, g.total - g.given - stock);
    if (q <= 0) return;
    const fill = new Map();
    for (let i = 0; i < q; i++) {
      const s = g.slots.reduce((b, x) => (x.capacity - x.stock > b.capacity - b.stock ? x : b), g.slots[0]);
      s.stock++;
      fill.set(s.code, (fill.get(s.code) ?? 0) + 1);
    }
    events.push({ x: toX(t), t, k: kind, g: g.key, prize: g.prize, q, before: stock, fill: [...fill], stock: stockOf(g), total: machineStock() });
    if (kind === 'refill') {
      const d = dayRow(t);
      if (d) {
        d.refills++;
        d.pieces += q;
      }
    }
  };

  // ---------- Vincite: quando ogni momento viene vinto ----------
  const wins = []; // { t, moment }
  let plays = 0;
  const loseXs = []; // posizioni delle giocate non vincenti sulla linea del tempo
  let unassigned = 0;
  const lostMoments = [];
  if (p.traffic === 'instant') {
    for (const m of moments) wins.push({ t: m.win_at, m });
  } else {
    const open = days.filter((d) => !d.closed && d.c > d.o);
    const avg = open.reduce((a, d) => a + (d.c - d.o), 0) / Math.max(1, open.length);
    let qi = 0; // prossimo momento non ancora vinto (in ordine)
    const queue = []; // momenti scattati e non ancora vinti
    for (const d of open) {
      const n = Math.max(0, Math.round((p.plays_per_day * (d.c - d.o)) / avg));
      const secs = Array.from({ length: n }, () => d.o + r.int(d.c - d.o)).sort((a, b) => a - b);
      // Momenti dei giorni passati: con 'same_day' decadono a fine giornata.
      if (contest.rollover === 'same_day') {
        while (queue.length && dayOf(queue[0].win_at) < d.date) lostMoments.push(queue.shift());
      }
      for (const sec of secs) {
        const t = ts(d, sec);
        while (qi < moments.length && moments[qi].win_at <= t) queue.push(moments[qi++]);
        if (contest.rollover === 'same_day') while (queue.length && dayOf(queue[0].win_at) < d.date) lostMoments.push(queue.shift());
        plays++;
        daily.get(d.date).plays++;
        if (queue.length) wins.push({ t, m: queue.shift() });
        else {
          // Giocata non vincente: nessun momento vincente da assegnare.
          loseXs.push(d.x0 + (sec - d.o));
          daily.get(d.date).losing++;
        }
      }
      // Momenti scattati in questa giornata dopo l'ultima giocata.
      while (qi < moments.length && dayOf(moments[qi].win_at) <= d.date) queue.push(moments[qi++]);
    }
    while (qi < moments.length) queue.push(moments[qi++]);
    if (contest.rollover === 'same_day') lostMoments.push(...queue);
    else {
      unassigned = queue.length;
      // Momenti rimasti senza giocata a fine concorso: i loro premi non escono.
      for (const m of queue) group(keyOf(m.prize_id)).total--;
    }
    for (const m of lostMoments) {
      const d = days[dayIdx.get(dayOf(m.win_at))];
      const t = d && !d.closed ? ts(d, d.c) : m.win_at;
      events.push({ x: toX(t), t, k: 'lost', g: keyOf(m.prize_id), prize: m.prize_id ? (prizeNames.get(m.prize_id) ?? null) : null, total: null });
      const row = dayRow(m.win_at);
      if (row) row.lost++;
      group(keyOf(m.prize_id)).total--; // premio non erogato: non va caricato
    }
  }

  // ---------- Carico iniziale (solo i pezzi che usciranno davvero, fino alla capienza) ----------
  const start = nextOpen(`${days[0].date} 00:00:00`) ?? `${days[0].date} 00:00:00`;
  for (const g of groups.values()) if (g.capacity > 0) load(g, start, 'load');

  // ---------- Erogazioni e refill, in ordine di tempo ----------
  let seq = 0;
  let last = null;
  let waitSum = 0;
  let waitMax = 0;
  let minStock = Infinity;
  const pendingDue = () => [...groups.values()].filter((g) => g.pending).sort((a, b) => (a.pending < b.pending ? -1 : 1));
  const runPending = (until) => {
    for (const g of pendingDue()) {
      if (g.pending > until) continue;
      const t = g.pending;
      g.pending = null;
      load(g, t, 'refill');
    }
  };
  const schedule = (g, t) => {
    if (g.pending || g.total - g.given <= stockOf(g)) return;
    if (stockOf(g) > g.threshold) return;
    const when = p.refill === 'plan' ? t : p.refill === 'delay' ? addMin(t, p.refill_delay_min) : nextOpen(t, false);
    if (when) g.pending = when;
  };
  for (const w of wins) {
    runPending(w.t);
    const g = groups.get(keyOf(w.m.prize_id));
    const row = dayRow(w.t);
    const wait = (new Date(w.t.replace(' ', 'T')) - new Date(w.m.win_at.replace(' ', 'T'))) / 1000;
    waitSum += wait;
    waitMax = Math.max(waitMax, wait);
    if (!g || g.slots.length === 0 || stockOf(g) === 0) {
      // Premio vinto ma nessun pezzo nelle piste: la molla gira a vuoto.
      if (g) g.given++;
      events.push({ x: toX(w.t), t: w.t, k: 'empty', g: g?.key ?? keyOf(w.m.prize_id), prize: g?.prize ?? null, moment: w.m.win_at, total: machineStock() });
      if (row) row.empty++;
      if (g) schedule(g, w.t);
      continue;
    }
    const pick = chooseSlot(
      g.slots.filter((s) => s.stock > 0).map((s) => ({ s, est: s.stock })),
      last,
      r.int,
    );
    const s = pick.s;
    s.stock--;
    s.vend_seq = ++seq;
    last = s;
    g.given++;
    const total = machineStock();
    minStock = Math.min(minStock, total);
    events.push({ x: toX(w.t), t: w.t, k: 'win', g: g.key, prize: g.prize, slot: s.code, moment: w.m.win_at, stock: stockOf(g), total });
    if (row) row.wins++;
    schedule(g, w.t);
    // Refill "subito": nello stesso istante, dopo la vincita.
    if (g.pending && g.pending <= w.t) runPending(w.t);
  }
  runPending('9999-12-31 23:59:59');

  events.sort((a, b) => a.x - b.x || (a.t < b.t ? -1 : a.t > b.t ? 1 : 0));
  // Scorta a fine giornata (dall'ultimo evento del giorno).
  let running = 0;
  const byDay = new Map();
  for (const e of events) if (e.total != null) byDay.set(dayOf(e.t), e.total);
  for (const d of daily.values()) {
    if (byDay.has(d.date)) running = byDay.get(d.date);
    d.stock_end = running;
  }

  const won = events.filter((e) => e.k === 'win').length;
  const refills = events.filter((e) => e.k === 'refill');
  const initial = events.filter((e) => e.k === 'load').reduce((a, e) => a + e.q, 0);
  return {
    contest: {
      id: contest.id,
      name: contest.name,
      code: contest.code,
      prize_mode: contest.prize_mode,
      use_codes: !!contest.use_codes,
      rollover: contest.rollover,
      auto_refill: !!contest.auto_refill,
    },
    rule: { mode: contest.refill_mode, threshold: contest.refill_threshold, unit: contest.refill_unit },
    params: p,
    machine: {
      rows: machine.rows,
      cols: machine.cols,
      capacity: slots.filter((s) => s.used).reduce((a, s) => a + s.capacity, 0),
      slots: slots.map(({ vend_seq, stock, ...s }) => s),
    },
    groups: [...groups.values()].map((g) => ({ key: g.key, prize: g.prize, capacity: g.capacity, slots: g.slots.length, moments: g.total, threshold: g.threshold })),
    days: days.map(({ o, c, ...d }) => d),
    total_x: totalX,
    plays: playsTimeline(p, loseXs, events, totalX),
    events,
    daily: [...daily.values()],
    summary: {
      moments: moments.length,
      wins: won,
      empty: events.filter((e) => e.k === 'empty').length,
      lost: lostMoments.length,
      unassigned,
      plays: p.traffic === 'plays' ? plays : won + events.filter((e) => e.k === 'empty').length,
      losing: loseXs.length,
      initial,
      refills: refills.length,
      refill_pieces: refills.reduce((a, e) => a + e.q, 0),
      refill_days: new Set(refills.map((e) => dayOf(e.t))).size,
      min_stock: Number.isFinite(minStock) ? minStock : null,
      wait_avg_s: wins.length ? Math.round(waitSum / wins.length) : 0,
      wait_max_s: Math.round(waitMax),
      codes: contest.use_codes ? db.prepare("SELECT COUNT(*) AS n FROM codes WHERE contest_id = ? AND status != 'void'").get(contest.id).n : null,
    },
  };
}

/** Massimo di giocate non vincenti inviate una per una (oltre, solo i conteggi per intervallo). */
const MAX_LOSE_XS = 40000;

/**
 * Giocate sulla linea del tempo (solo con le giocate al giorno): per intervalli di almeno 15 minuti
 * di apertura (al massimo ~400 barre), giocate non vincenti e vincenti; più le posizioni delle singole
 * giocate non vincenti, se non sono troppe.
 */
function playsTimeline(p, loseXs, events, totalX) {
  if (p.traffic !== 'plays') return null;
  const step = Math.max(900, Math.ceil(totalX / 400 / 900) * 900);
  const n = Math.max(1, Math.ceil(totalX / step));
  const lose = new Array(n).fill(0);
  const win = new Array(n).fill(0);
  const at = (x) => Math.min(n - 1, Math.floor(x / step));
  for (const x of loseXs) lose[at(x)]++;
  for (const e of events) if (e.k === 'win' || e.k === 'empty') win[at(e.x)]++;
  return { bucket_s: step, lose, win, losing: loseXs.length, lose_xs: loseXs.length <= MAX_LOSE_XS ? loseXs : null };
}
