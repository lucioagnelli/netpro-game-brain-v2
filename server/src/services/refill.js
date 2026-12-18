import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { dayOf, secToTime, dateRange } from '../time.js';
import { getContest } from './contests.js';
import { getMachine } from './machine.js';
import { getPlan } from './plan.js';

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

function demandEvents(db, contest, now) {
  const plan = getPlan(db, contest.id, now);
  if (plan.generated) {
    const sameDay = contest.rollover === 'same_day';
    const rows = db
      .prepare('SELECT win_at FROM winning_moments WHERE contest_id = ? AND play_id IS NULL ORDER BY win_at, id')
      .all(contest.id)
      .map((r) => r.win_at)
      .filter((t) => !(sameDay && dayOf(t) < dayOf(now)));
    // I momenti già scaduti verranno vinti dalla prossima giocata: contano come erogazioni immediate.
    return { basis: 'plan', events: rows.map((t) => (t < now ? now : t)), plan };
  }
  // Piano non ancora generato: premi del giorno distribuiti in modo uniforme nell'orario di apertura.
  const events = [];
  for (const d of plan.days) {
    for (let i = 0; i < d.prizes; i++) {
      events.push(`${d.date} ${secToTime(d.from + Math.floor(((i + 0.5) * d.available) / d.prizes))}`);
    }
  }
  return { basis: 'estimate', events, plan };
}

export function getRefill(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const machine = getMachine(db);
  const capacity = machine.summary.capacity;
  const slots = machine.summary.enabled;
  const loads = db.prepare('SELECT * FROM stock_loads WHERE contest_id = ? ORDER BY at, id').all(contest.id);
  const loaded = loads.reduce((a, l) => a + l.quantity, 0);
  // Premi usciti dalla macchina. Per la scorta contano solo quelli dopo la prima registrazione di carico:
  // chi inizia a registrare a concorso avviato inserisce come primo carico i pezzi presenti in quel momento.
  const since = loads[0]?.at ?? '';
  const dispensedSql = "SELECT COUNT(*) AS n FROM plays WHERE contest_id = ? AND result = 'win' AND COALESCE(delivery, '') != 'failed' AND played_at >= ?";
  const dispensed = db.prepare(dispensedSql).get(contest.id, '').n;
  const dispensedSinceLoad = db.prepare(dispensedSql).get(contest.id, since).n;
  const { basis, events, plan } = demandEvents(db, contest, now);

  const thresholdPieces =
    contest.refill_mode === 'empty' ? 0 : contest.refill_unit === 'slot' ? contest.refill_threshold * slots : contest.refill_threshold;
  const warnings = [];
  if (capacity <= 0) warnings.push('La macchina non ha piste attive con capienza: configurala nella pagina Macchina.');
  if (thresholdPieces >= capacity && capacity > 0) {
    warnings.push(`La soglia (${thresholdPieces} pezzi) non è inferiore alla capienza della macchina (${capacity}): ogni erogazione richiederebbe un refill.`);
  }

  const tracked = loads.length > 0;
  const started = contest.start_date <= dayOf(now);
  let stock;
  let initialLoad = null;
  if (tracked) {
    stock = loaded - dispensedSinceLoad;
    if (stock < 0) warnings.push(`La scorta calcolata è negativa (${stock}): registra una rettifica con il conteggio reale dei pezzi.`);
  } else if (dispensed === 0 && !started) {
    // Concorso non iniziato: il primo intervento è il carico iniziale.
    initialLoad = { quantity: Math.min(capacity, events.length), before: contest.start_date };
    stock = initialLoad.quantity;
  } else {
    stock = Math.min(capacity, contest.total_prizes) - dispensed;
    warnings.push('Nessun carico registrato: si assume che la macchina sia stata riempita all\'inizio del concorso. Registra i carichi per una previsione precisa.');
  }

  const effectiveThreshold = capacity > 0 ? Math.min(thresholdPieces, capacity - 1) : 0;
  const sim = simulateRefills({ events, stock, capacity, threshold: effectiveThreshold, startAt: started ? now : `${contest.start_date} 00:00:00` });
  if (sim.shortage > 0) warnings.push(`${sim.shortage} premi non potrebbero essere erogati per mancanza di scorta.`);

  const today = dayOf(now);
  let running = Math.max(0, stock);
  const timeline = dateRange(started ? today : contest.start_date, contest.end_date).map((date) => {
    const d = sim.days.get(date) ?? { date, dispensed: 0, refilled: 0, visits: 0, stock_end: null };
    running = d.stock_end ?? running;
    return { date, dispensed: d.dispensed, refilled: d.refilled, visits: d.visits, stock_end: running };
  });

  const total = contest.total_prizes;
  return {
    settings: { refill_mode: contest.refill_mode, refill_threshold: contest.refill_threshold, refill_unit: contest.refill_unit },
    machine: { capacity, slots, name: machine.name },
    basis,
    plan_generated: plan.generated,
    tracked,
    threshold_pieces: thresholdPieces,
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
    loads: loads.slice().reverse(),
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
    if (unit === 'slot' && m.enabled && threshold >= Math.max(...getMachine(db).slots.filter((s) => s.enabled).map((s) => s.capacity))) {
      throw new AppError('La soglia per pista deve essere inferiore alla capienza delle piste');
    }
    if (pieces >= m.capacity) throw new AppError(`La soglia (${pieces} pezzi) deve essere inferiore alla capienza della macchina (${m.capacity})`);
  }
  tx(db, () => {
    db.prepare('UPDATE contests SET refill_mode = ?, refill_threshold = ?, refill_unit = ?, updated_at = ? WHERE id = ?').run(mode, threshold, unit, now, contest.id);
    const label = mode === 'empty' ? 'a macchina vuota' : `sotto ${threshold} pezzi ${unit === 'slot' ? 'per pista' : 'nella macchina'}`;
    logEvent(db, { type: 'refill.settings', actor, contestId: contest.id, message: `Regola di refill: ${label}` }, now);
  });
  return getRefill(db, contest.id, now);
}

export function addStockLoad(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  const kind = KINDS[input.kind] ? input.kind : null;
  if (!kind) throw new AppError('Tipo di carico non valido');
  const quantity = toInt(input.quantity, { min: -99_999, max: 99_999, field: 'Quantità' });
  if (quantity === 0) throw new AppError('La quantità non può essere 0');
  if (kind !== 'adjust' && quantity < 0) throw new AppError('Per togliere pezzi usa una rettifica');
  const current = getRefill(db, contest.id, now);
  const after = (current.tracked ? current.stock : 0) + quantity;
  if (after > current.machine.capacity) {
    throw new AppError(`Dopo il carico la macchina avrebbe ${after} pezzi, oltre la capienza di ${current.machine.capacity}`);
  }
  if (after < 0) throw new AppError(`La scorta risulterebbe negativa (${after})`);
  return tx(db, () => {
    db.prepare('INSERT INTO stock_loads (contest_id, at, kind, quantity, note, actor) VALUES (?, ?, ?, ?, ?, ?)').run(contest.id, now, kind, quantity, str(input.note, 200), actor);
    logEvent(db, { type: 'stock.load', actor, contestId: contest.id, message: `${KINDS[kind]}: ${quantity > 0 ? '+' : ''}${quantity} pezzi (scorta ${after})` }, now);
    return getRefill(db, contest.id, now);
  });
}

export function deleteStockLoad(db, contestId, loadId, actor, now) {
  const contest = getContest(db, contestId, now);
  return tx(db, () => {
    const l = db.prepare('SELECT * FROM stock_loads WHERE id = ? AND contest_id = ?').get(Number(loadId), contest.id);
    if (!l) throw notFound('Carico');
    db.prepare('DELETE FROM stock_loads WHERE id = ?').run(l.id);
    logEvent(db, { type: 'stock.deleted', actor, contestId: contest.id, level: 'warn', message: `Eliminata registrazione ${KINDS[l.kind].toLowerCase()} del ${l.at} (${l.quantity} pezzi)` }, now);
    return getRefill(db, contest.id, now);
  });
}
