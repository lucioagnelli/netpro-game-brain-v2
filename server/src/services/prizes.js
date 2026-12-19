import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { getContest } from './contests.js';
import { getMachine } from './machine.js';

/**
 * Premi del concorso.
 *  - single: premio unico (contenitore a sorpresa), erogabile da tutte le piste attive.
 *            Il numero premi è contests.total_prizes.
 *  - multi:  più tipi di premio; ogni pista contiene un solo tipo. Il numero premi del concorso
 *            è la somma delle quantità dei premi (contests.total_prizes viene tenuto allineato).
 */

export const COLORS = ['blue', 'orange', 'grape', 'teal', 'pink', 'lime', 'cyan', 'red', 'violet', 'yellow', 'indigo', 'green'];

const posKey = (r, c) => `${r}-${c}`;

/** Premi del concorso con piste assegnate, capienza e piste libere. */
export function getPrizes(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const machine = getMachine(db);
  const bySlotPos = new Map(machine.slots.map((s) => [posKey(s.row_idx, s.col_idx), s]));
  const assigned = db.prepare('SELECT row_idx, col_idx, prize_id FROM prize_slots WHERE contest_id = ?').all(contest.id);
  const prizes = db
    .prepare(
      `SELECT p.*,
              (SELECT COUNT(*) FROM winning_moments m WHERE m.prize_id = p.id) AS moments,
              (SELECT COUNT(*) FROM winning_moments m WHERE m.prize_id = p.id AND m.play_id IS NOT NULL) AS won
         FROM prizes p WHERE p.contest_id = ? ORDER BY p.sort, p.id`,
    )
    .all(contest.id)
    .map((p) => ({ ...p, slots: [] }));
  const byId = new Map(prizes.map((p) => [p.id, p]));
  const slotPrize = {}; // slot id -> prize id (per la vista della macchina)
  for (const a of assigned) {
    const s = bySlotPos.get(posKey(a.row_idx, a.col_idx));
    const p = byId.get(a.prize_id);
    if (!s || !p) continue; // posizione non più presente nel layout
    p.slots.push(s);
    slotPrize[s.id] = p.id;
  }
  for (const p of prizes) {
    const enabled = p.slots.filter((s) => s.enabled);
    p.capacity = enabled.reduce((a, s) => a + s.capacity, 0);
    p.enabled_slots = enabled.length;
    p.slot_codes = p.slots.map((s) => s.code);
    p.problems = [];
    if (contest.prize_mode === 'multi') {
      if (enabled.length === 0) p.problems.push('nessuna pista attiva assegnata');
      if (p.quantity === 0) p.problems.push('quantità 0');
    }
    delete p.slots;
  }
  const locked = !!contest.plan_generated_at;
  const total = contest.prize_mode === 'multi' ? prizes.reduce((a, p) => a + p.quantity, 0) : contest.total_prizes;
  const problems = [];
  if (contest.prize_mode === 'multi') {
    if (prizes.length === 0) problems.push('Nessun premio definito');
    for (const p of prizes) for (const x of p.problems) problems.push(`${p.name}: ${x}`);
  }
  return {
    mode: contest.prize_mode,
    locked,
    total,
    prizes,
    slot_prize: slotPrize,
    free_slots: machine.slots.filter((s) => s.enabled && !slotPrize[s.id]).map((s) => s.code),
    problems,
  };
}

function ensureUnlocked(contest, what) {
  if (contest.plan_generated_at) throw new AppError(`Piano vincite già generato: per ${what} bisogna prima annullare il piano`, { code: 'PLAN_LOCKED' });
}

/** Allinea contests.total_prizes alla somma delle quantità (solo modalità multi). */
function syncTotal(db, contestId, now) {
  const c = db.prepare('SELECT prize_mode FROM contests WHERE id = ?').get(contestId);
  if (c.prize_mode !== 'multi') return;
  const total = db.prepare('SELECT COALESCE(SUM(quantity), 0) AS n FROM prizes WHERE contest_id = ?').get(contestId).n;
  db.prepare('UPDATE contests SET total_prizes = ?, updated_at = ? WHERE id = ?').run(total, now, contestId);
}

export function setPrizeMode(db, contestId, mode, actor, now) {
  const contest = getContest(db, contestId, now);
  if (!['single', 'multi'].includes(mode)) throw new AppError('Modalità premi non valida');
  if (mode === contest.prize_mode) return getPrizes(db, contest.id, now);
  ensureUnlocked(contest, 'cambiare la modalità dei premi');
  tx(db, () => {
    db.prepare('UPDATE contests SET prize_mode = ?, updated_at = ? WHERE id = ?').run(mode, now, contest.id);
    syncTotal(db, contest.id, now);
    logEvent(db, { type: 'prizes.mode', actor, contestId: contest.id, message: `Modalità premi: ${mode === 'multi' ? 'premi diversi per pista' : 'premio unico'}` }, now);
  });
  return getPrizes(db, contest.id, now);
}

function validPrize(input, prev = {}) {
  const name = input.name === undefined ? prev.name : str(input.name, 60);
  if (!name) throw new AppError('Inserire il nome del premio');
  const quantity = input.quantity === undefined ? prev.quantity : toInt(input.quantity, { min: 0, max: 1_000_000, field: 'Quantità' });
  const color = COLORS.includes(input.color) ? input.color : (prev.color ?? null);
  return { name, quantity, color };
}

export function createPrize(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  if (contest.prize_mode !== 'multi') throw new AppError('I tipi di premio si definiscono nella modalità "premi diversi per pista"');
  ensureUnlocked(contest, 'aggiungere premi');
  const p = validPrize(input);
  if (db.prepare('SELECT 1 FROM prizes WHERE contest_id = ? AND name = ?').get(contest.id, p.name)) throw new AppError(`Esiste già un premio "${p.name}"`);
  tx(db, () => {
    const n = db.prepare('SELECT COUNT(*) AS n, COALESCE(MAX(sort), 0) AS s FROM prizes WHERE contest_id = ?').get(contest.id);
    const color = p.color ?? COLORS[n.n % COLORS.length];
    db.prepare('INSERT INTO prizes (contest_id, name, quantity, color, sort, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(contest.id, p.name, p.quantity, color, n.s + 1, now);
    syncTotal(db, contest.id, now);
    logEvent(db, { type: 'prizes.created', actor, contestId: contest.id, message: `Premio "${p.name}" aggiunto (${p.quantity} pezzi)` }, now);
  });
  return getPrizes(db, contest.id, now);
}

function loadPrize(db, contest, prizeId) {
  const p = db.prepare('SELECT * FROM prizes WHERE id = ? AND contest_id = ?').get(Number(prizeId), contest.id);
  if (!p) throw notFound('Premio');
  return p;
}

export function updatePrize(db, contestId, prizeId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  const prev = loadPrize(db, contest, prizeId);
  const p = validPrize(input, prev);
  // Dopo la generazione del piano il nome si può correggere, la quantità no (è nei momenti vincenti).
  if (p.quantity !== prev.quantity) ensureUnlocked(contest, 'cambiare le quantità');
  if (p.name !== prev.name && db.prepare('SELECT 1 FROM prizes WHERE contest_id = ? AND name = ? AND id != ?').get(contest.id, p.name, prev.id)) {
    throw new AppError(`Esiste già un premio "${p.name}"`);
  }
  tx(db, () => {
    db.prepare('UPDATE prizes SET name = ?, quantity = ?, color = ? WHERE id = ?').run(p.name, p.quantity, p.color, prev.id);
    syncTotal(db, contest.id, now);
    logEvent(db, { type: 'prizes.updated', actor, contestId: contest.id, message: `Premio "${p.name}" aggiornato (${p.quantity} pezzi)` }, now);
  });
  return getPrizes(db, contest.id, now);
}

export function deletePrize(db, contestId, prizeId, actor, now) {
  const contest = getContest(db, contestId, now);
  const p = loadPrize(db, contest, prizeId);
  ensureUnlocked(contest, 'eliminare premi');
  tx(db, () => {
    db.prepare('DELETE FROM prizes WHERE id = ?').run(p.id);
    syncTotal(db, contest.id, now);
    logEvent(db, { type: 'prizes.deleted', actor, contestId: contest.id, level: 'warn', message: `Premio "${p.name}" eliminato` }, now);
  });
  return getPrizes(db, contest.id, now);
}

/**
 * Assegna le piste (id di machine_slots) a un premio, oppure le libera (prizeId null).
 * Una pista appartiene a un solo premio: assegnarla a un premio la toglie dall'altro.
 * Consentito anche a piano generato (es. pista guasta da sostituire).
 */
export function assignSlots(db, contestId, { prizeId, slotIds }, actor, now) {
  const contest = getContest(db, contestId, now);
  if (contest.prize_mode !== 'multi') throw new AppError('Le piste si assegnano ai premi solo nella modalità "premi diversi per pista"');
  if (!Array.isArray(slotIds) || slotIds.length === 0) throw new AppError('Nessuna pista selezionata');
  const prize = prizeId == null ? null : loadPrize(db, contest, prizeId);
  const slots = slotIds.map((id) => {
    const s = db.prepare('SELECT * FROM machine_slots WHERE id = ?').get(Number(id));
    if (!s) throw new AppError(`Pista ${id} inesistente`);
    return s;
  });
  tx(db, () => {
    const del = db.prepare('DELETE FROM prize_slots WHERE contest_id = ? AND row_idx = ? AND col_idx = ?');
    const ins = db.prepare('INSERT INTO prize_slots (contest_id, row_idx, col_idx, prize_id) VALUES (?, ?, ?, ?)');
    for (const s of slots) {
      del.run(contest.id, s.row_idx, s.col_idx);
      if (prize) ins.run(contest.id, s.row_idx, s.col_idx, prize.id);
    }
    const codes = slots.map((s) => s.code).join(', ');
    logEvent(
      db,
      {
        type: 'prizes.slots',
        actor,
        contestId: contest.id,
        level: contest.plan_generated_at ? 'warn' : 'info',
        message: prize ? `Piste ${codes} assegnate a "${prize.name}"` : `Piste ${codes} liberate`,
      },
      now,
    );
  });
  return getPrizes(db, contest.id, now);
}

/** Piste attive che possono erogare un premio (tutte in modalità single). */
export function slotsForPrize(db, contest, prizeId) {
  if (contest.prize_mode !== 'multi' || prizeId == null) {
    return db.prepare('SELECT * FROM machine_slots WHERE enabled = 1 AND capacity > 0').all();
  }
  return db
    .prepare(
      `SELECT s.* FROM machine_slots s
         JOIN prize_slots ps ON ps.row_idx = s.row_idx AND ps.col_idx = s.col_idx
        WHERE ps.contest_id = ? AND ps.prize_id = ? AND s.enabled = 1 AND s.capacity > 0`,
    )
    .all(contest.id, prizeId);
}
