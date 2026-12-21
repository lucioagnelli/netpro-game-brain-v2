import crypto from 'node:crypto';
import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { getContest } from './contests.js';

export const MAX_BATCH = 200_000;
const SPACE = 1_000_000;

/**
 * Codici esclusi perché facili da indovinare o da digitare per sbaglio:
 * tutte cifre uguali (111111), sequenze crescenti/decrescenti (123456, 987654),
 * due o tre cifre ripetute (121212, 123123).
 */
export function isWeakCode(code) {
  if (/^(\d)\1{5}$/.test(code)) return true;
  const d = [...code].map(Number);
  const step = d[1] - d[0];
  if ((step === 1 || step === -1) && d.every((v, i) => i === 0 || v - d[i - 1] === step)) return true;
  if (/^(\d\d)\1\1$/.test(code) || /^(\d{3})\1$/.test(code)) return true;
  return false;
}

/** Estrae n codici a 6 cifre (zeri iniziali compresi) non presenti in `existing`. */
export function drawCodes(n, existing, randomInt = crypto.randomInt) {
  const out = new Set();
  let guard = 0;
  while (out.size < n) {
    if (++guard > n * 50 + 10_000) throw new AppError('Spazio dei codici quasi esaurito: impossibile generarne altri');
    const code = String(randomInt(SPACE)).padStart(6, '0');
    if (existing.has(code) || out.has(code) || isWeakCode(code)) continue;
    out.add(code);
  }
  return [...out];
}

export function generateBatch(db, contestId, input, actor, now, randomInt = crypto.randomInt) {
  const contest = getContest(db, contestId, now);
  if (!contest.use_codes) throw new AppError('Questo concorso non usa i codici: la giocata parte con un tocco dello schermo', { code: 'NO_CODES' });
  const quantity = toInt(input.quantity, { min: 1, max: MAX_BATCH, field: 'Quantità' });
  const used = db.prepare('SELECT COUNT(*) AS n FROM codes').get().n;
  // Tetto al 50% dello spazio: oltre, indovinare un codice valido diventa troppo facile.
  if (used + quantity > SPACE / 2) {
    throw new AppError(`Troppi codici: ne esistono già ${used}, il massimo complessivo è ${SPACE / 2}`);
  }
  const batches = db.prepare('SELECT COUNT(*) AS n FROM code_batches WHERE contest_id = ?').get(contest.id).n;
  const label = str(input.label, 80) || `Lotto ${batches + 1}`;
  return tx(db, () => {
    // Si escludono anche i codici di servizio: un codice non può valere sia per i clienti sia per le prove.
    const existing = new Set([...db.prepare('SELECT code FROM codes').all(), ...db.prepare('SELECT code FROM service_codes').all()].map((r) => r.code));
    const codes = drawCodes(quantity, existing, randomInt);
    const batchId = Number(
      db
        .prepare('INSERT INTO code_batches (contest_id, label, quantity, created_at, created_by) VALUES (?, ?, ?, ?, ?)')
        .run(contest.id, label, quantity, now, actor).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO codes (contest_id, batch_id, code) VALUES (?, ?, ?)');
    for (const c of codes) ins.run(contest.id, batchId, c);
    logEvent(db, { type: 'codes.generated', actor, contestId: contest.id, message: `Generati ${quantity} codici (${label})`, data: { batchId } }, now);
    return { id: batchId, label, quantity };
  });
}

export function listBatches(db, contestId) {
  return db
    .prepare(
      `SELECT b.*, COUNT(k.id) AS total,
              COALESCE(SUM(k.status = 'available'), 0) AS available,
              COALESCE(SUM(k.status = 'used'), 0) AS used,
              COALESCE(SUM(k.status = 'void'), 0) AS void
         FROM code_batches b LEFT JOIN codes k ON k.batch_id = b.id
        WHERE b.contest_id = ? GROUP BY b.id ORDER BY b.id DESC`,
    )
    .all(Number(contestId));
}

export function codesSummary(db, contestId) {
  return db
    .prepare(
      `SELECT COUNT(*) AS total, COALESCE(SUM(status = 'available'), 0) AS available,
              COALESCE(SUM(status = 'used'), 0) AS used, COALESCE(SUM(status = 'void'), 0) AS void
         FROM codes WHERE contest_id = ?`,
    )
    .get(Number(contestId));
}

export function lookupCode(db, contestId, code) {
  const c = str(code, 6);
  if (!/^\d{6}$/.test(c)) throw new AppError('Il codice deve essere di 6 cifre');
  const row = db
    .prepare(
      `SELECT k.*, b.label AS batch_label, p.played_at, p.result
         FROM codes k JOIN code_batches b ON b.id = k.batch_id LEFT JOIN plays p ON p.id = k.play_id
        WHERE k.code = ? AND k.contest_id = ?`,
    )
    .get(c, Number(contestId));
  if (!row) throw notFound('Codice');
  return row;
}

export function voidBatch(db, contestId, batchId, actor, now) {
  return tx(db, () => {
    const b = db.prepare('SELECT * FROM code_batches WHERE id = ? AND contest_id = ?').get(Number(batchId), Number(contestId));
    if (!b) throw notFound('Lotto');
    const n = db.prepare("UPDATE codes SET status = 'void' WHERE batch_id = ? AND status = 'available'").run(b.id).changes;
    db.prepare('UPDATE code_batches SET voided_at = ? WHERE id = ?').run(now, b.id);
    logEvent(db, { type: 'codes.voided', actor, contestId: b.contest_id, level: 'warn', message: `Annullati ${n} codici non usati del lotto "${b.label}"` }, now);
    return { voided: n };
  });
}

export function deleteBatch(db, contestId, batchId, actor, now) {
  return tx(db, () => {
    const b = db.prepare('SELECT * FROM code_batches WHERE id = ? AND contest_id = ?').get(Number(batchId), Number(contestId));
    if (!b) throw notFound('Lotto');
    if (b.exported_at) throw new AppError('Il lotto è già stato esportato: si può solo annullare');
    if (db.prepare("SELECT 1 FROM codes WHERE batch_id = ? AND status = 'used' LIMIT 1").get(b.id)) throw new AppError('Il lotto contiene codici già giocati');
    db.prepare('DELETE FROM code_batches WHERE id = ?').run(b.id);
    logEvent(db, { type: 'codes.deleted', actor, contestId: b.contest_id, message: `Eliminato il lotto "${b.label}" (${b.quantity} codici)` }, now);
  });
}

/** Righe per l'export Excel; segna i lotti come esportati. */
export function exportCodes(db, contestId, batchId, actor, now) {
  const contest = getContest(db, contestId, now);
  const where = batchId ? 'k.contest_id = ? AND k.batch_id = ?' : 'k.contest_id = ?';
  const args = batchId ? [contest.id, Number(batchId)] : [contest.id];
  const rows = db
    .prepare(
      `SELECT k.code, b.label AS batch, k.status, k.used_at FROM codes k JOIN code_batches b ON b.id = k.batch_id
        WHERE ${where} ORDER BY k.batch_id, k.id`,
    )
    .all(...args);
  if (batchId && rows.length === 0 && !db.prepare('SELECT 1 FROM code_batches WHERE id = ? AND contest_id = ?').get(Number(batchId), contest.id)) {
    throw notFound('Lotto');
  }
  tx(db, () => {
    db.prepare(`UPDATE code_batches SET exported_at = COALESCE(exported_at, ?) WHERE contest_id = ?${batchId ? ' AND id = ?' : ''}`).run(now, ...args);
    logEvent(db, { type: 'codes.exported', actor, contestId: contest.id, message: `Esportati ${rows.length} codici in Excel`, data: { batchId: batchId ?? null } }, now);
  });
  return { contest, rows };
}
