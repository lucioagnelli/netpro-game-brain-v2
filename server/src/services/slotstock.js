import { notFound } from '../errors.js';
import { getMachine } from './machine.js';
import { activeContest } from './contests.js';

/**
 * Premi rimasti in ogni pista per un concorso (stima). Dopo ogni carico iniziale o refill le piste si
 * considerano piene (fino alla capienza); da lì si sottraggono le vincite erogate da quella pista
 * (in attesa o consegnate). Con premi diversi per pista il riferimento è l'ultimo carico di quel premio.
 * È lo stesso calcolo usato per scegliere la pista da cui erogare (pickSlot).
 */
export function slotStock(db, contestId) {
  const contest = db.prepare('SELECT id, code, name, prize_mode FROM contests WHERE id = ?').get(contestId);
  if (!contest) throw notFound('Concorso');
  const machine = getMachine(db);
  const multi = contest.prize_mode === 'multi';

  const prizeAt = new Map(
    multi
      ? db
          .prepare('SELECT ps.row_idx, ps.col_idx, p.id, p.name, p.color FROM prize_slots ps JOIN prizes p ON p.id = ps.prize_id WHERE ps.contest_id = ?')
          .all(contest.id)
          .map((r) => [`${r.row_idx}-${r.col_idx}`, { id: r.id, name: r.name, color: r.color }])
      : [],
  );
  const loads = db.prepare("SELECT prize_id, MAX(at) AS at FROM stock_loads WHERE contest_id = ? AND kind IN ('load', 'refill') GROUP BY prize_id").all(contest.id);
  const sinceAll = loads.reduce((m, l) => (l.at > m ? l.at : m), '');
  const sinceOf = (prizeId) => (multi ? (loads.find((l) => l.prize_id === prizeId)?.at ?? '') : sinceAll);
  const tracked = db.prepare('SELECT 1 FROM stock_loads WHERE contest_id = ? LIMIT 1').get(contest.id) != null;

  const wins = db
    .prepare("SELECT slot_code, played_at FROM plays WHERE contest_id = ? AND result = 'win' AND delivery IN ('pending', 'delivered') AND slot_code IS NOT NULL")
    .all(contest.id);
  const byCode = new Map();
  for (const w of wins) {
    if (!byCode.has(w.slot_code)) byCode.set(w.slot_code, []);
    byCode.get(w.slot_code).push(w.played_at);
  }

  let stock = 0;
  let capacity = 0;
  const slots = machine.slots.map((s) => {
    const prize = multi ? (prizeAt.get(`${s.row_idx}-${s.col_idx}`) ?? null) : null;
    // Pista non usata nel concorso: disattivata, senza capienza o (premi per pista) senza premio.
    const used = s.enabled && s.capacity > 0 && (!multi || prize);
    let left = null;
    if (used) {
      const since = sinceOf(prize?.id);
      const out = (byCode.get(s.code) ?? []).filter((at) => at >= since).length;
      left = Math.max(0, s.capacity - out);
      stock += left;
      capacity += s.capacity;
    }
    return { id: s.id, row_idx: s.row_idx, col_idx: s.col_idx, code: s.code, capacity: s.capacity, enabled: s.enabled, used: !!used, stock: left, prize };
  });
  return {
    contest: { id: contest.id, code: contest.code, name: contest.name, prize_mode: contest.prize_mode },
    rows: machine.rows,
    cols: machine.cols,
    tracked,
    totals: { stock, capacity, empty: slots.filter((s) => s.used && s.stock === 0).length, low: slots.filter((s) => s.used && s.stock > 0 && s.stock / s.capacity <= 0.25).length },
    slots,
  };
}

/** Scorte delle piste del concorso in corso (null se oggi non c'è un concorso). */
export function currentSlotStock(db, now) {
  const c = activeContest(db, now);
  return c ? slotStock(db, c.id) : null;
}
