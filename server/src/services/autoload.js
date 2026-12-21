import { getMachine } from './machine.js';

/**
 * Carichi "automatici" per i concorsi con refill secondo il piano (contests.auto_refill = 1).
 * L'operatore riceve il calendario dei refill e lo segue senza registrare nulla: si considera quindi
 *  - il carico iniziale all'inizio del concorso: piste riempite fino alla capienza (senza superare i
 *    premi del concorso);
 *  - un refill subito dopo ogni vincita che porta la scorta alla soglia della regola di refill
 *    (a macchina vuota, o sotto N pezzi nella macchina / per pista): riempimento fino alla capienza,
 *    senza superare i premi ancora da erogare. È la stessa regola della previsione dei refill.
 * Si considerano solo le vincite già avvenute: i refill futuri restano nella previsione.
 *
 * Restituisce righe con la stessa forma di stock_loads (id negativi, auto = true); i refill dopo una
 * vincita hanno after_win = true (vanno applicati dopo quella vincita, nello stesso istante).
 */
export function autoLoads(db, contest) {
  const machine = getMachine(db);
  const multi = contest.prize_mode === 'multi';
  // Gruppi: tutta la macchina (premio unico) o le piste di ogni premio.
  const groups = [];
  if (!multi) {
    const slots = machine.slots.filter((s) => s.enabled && s.capacity > 0);
    groups.push({ prize_id: null, capacity: slots.reduce((a, s) => a + s.capacity, 0), slots: slots.length, total: contest.total_prizes });
  } else {
    const rows = db
      .prepare(
        `SELECT p.id, p.quantity, COUNT(s.id) AS slots, COALESCE(SUM(s.capacity), 0) AS capacity
           FROM prizes p
           LEFT JOIN prize_slots ps ON ps.prize_id = p.id AND ps.contest_id = p.contest_id
           LEFT JOIN machine_slots s ON s.row_idx = ps.row_idx AND s.col_idx = ps.col_idx AND s.enabled = 1 AND s.capacity > 0
          WHERE p.contest_id = ? GROUP BY p.id ORDER BY p.id`,
      )
      .all(contest.id);
    for (const r of rows) groups.push({ prize_id: r.id, capacity: r.capacity, slots: r.slots, total: r.quantity });
  }
  const start = `${contest.start_date} 00:00:00`;
  const out = [];
  let id = 0;
  for (const g of groups) {
    if (g.capacity <= 0 || g.total <= 0) continue;
    const thresholdPieces = contest.refill_mode === 'empty' ? 0 : contest.refill_unit === 'slot' ? contest.refill_threshold * g.slots : contest.refill_threshold;
    const threshold = Math.min(thresholdPieces, g.capacity - 1);
    const wins = db
      .prepare(
        multi
          ? `SELECT p.played_at FROM plays p JOIN winning_moments m ON m.id = p.moment_id
              WHERE p.contest_id = ? AND m.prize_id = ? AND p.result = 'win' AND COALESCE(p.delivery, '') != 'failed' ORDER BY p.played_at, p.id`
          : `SELECT p.played_at FROM plays p WHERE p.contest_id = ? AND p.result = 'win' AND COALESCE(p.delivery, '') != 'failed' ORDER BY p.played_at, p.id`,
      )
      .all(...(multi ? [contest.id, g.prize_id] : [contest.id]))
      .map((w) => w.played_at);
    let stock = Math.min(g.capacity, g.total);
    out.push({
      id: --id,
      at: wins[0] && wins[0] < start ? wins[0] : start,
      kind: 'load',
      quantity: stock,
      prize_id: g.prize_id,
      auto: true,
      after_win: false,
      note: 'Carico iniziale (automatico)',
    });
    let given = 0;
    for (const at of wins) {
      if (stock > 0) stock--;
      given++;
      const remaining = g.total - given;
      if (stock <= threshold && remaining > stock) {
        const q = Math.min(g.capacity - stock, remaining - stock);
        if (q > 0) {
          out.push({ id: --id, at, kind: 'refill', quantity: q, prize_id: g.prize_id, auto: true, after_win: true, note: 'Refill secondo il piano (automatico)' });
          stock += q;
        }
      }
    }
  }
  return out;
}
