import crypto from 'node:crypto';
import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { getContest } from './contests.js';
import { drawCodes } from './codes.js';

export const OUTCOMES = { win: 'Vince sempre', lose: 'Non vince mai', alternate: 'Alterna vincita e non vincita' };
export const SERVICE_REASONS = {
  CODE_FORMAT: 'Codice non nel formato a 6 cifre',
  CODE_INVALID: 'Codice di servizio inesistente per il concorso in prova',
  CUSTOMER_CODE: 'Codice cliente: in modalità prova non viene accettato (e non viene bruciato)',
  BATCH_VOID: 'Lotto di servizio annullato',
  TEST_MODE_OFF: 'Codice di servizio usato senza modalità prova attiva',
  NO_PRIZE_SLOTS: 'Nessun premio con piste assegnate da erogare',
};
const addMinutes = (ts, m) => {
  const d = new Date(`${ts.replace(' ', 'T')}`);
  d.setMinutes(d.getMinutes() + m);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

// ---------- Modalità prova ----------

/** Stato della modalità prova; attiva finché non scade "until". */
export function getTestMode(db, now) {
  const t = db
    .prepare(
      `SELECT t.*, c.name AS contest_name, c.code AS contest_code, c.use_codes, p.name AS prize_name
         FROM test_mode t LEFT JOIN contests c ON c.id = t.contest_id LEFT JOIN prizes p ON p.id = t.prize_id WHERE t.id = 1`,
    )
    .get();
  const active = !!(t.contest_id && t.until && t.until > now);
  return {
    active,
    contest_id: active ? t.contest_id : null,
    contest_name: active ? t.contest_name : null,
    contest_code: active ? t.contest_code : null,
    started_at: active ? t.started_at : null,
    started_by: active ? t.started_by : null,
    until: active ? t.until : null,
    // Concorso senza codici: la prova parte con un tocco, con l'esito scelto all'attivazione.
    use_codes: active ? !!t.use_codes : null,
    outcome: active && !t.use_codes ? t.outcome : null,
    outcome_text: active && !t.use_codes ? (OUTCOMES[t.outcome] ?? null) : null,
    prize_id: active && !t.use_codes ? t.prize_id : null,
    prize_name: active && !t.use_codes ? t.prize_name : null,
    uses: active ? t.uses : 0,
  };
}

export function startTestMode(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  const minutes = toInt(input.minutes ?? 30, { min: 5, max: 240, field: 'Durata' });
  const until = addMinutes(now, minutes);
  let outcome = null;
  let prizeId = null;
  if (!contest.use_codes) {
    outcome = OUTCOMES[input.outcome] ? input.outcome : 'win';
    if (input.prize_id && contest.prize_mode === 'multi') {
      prizeId = db.prepare('SELECT id FROM prizes WHERE id = ? AND contest_id = ?').get(Number(input.prize_id), contest.id)?.id ?? null;
      if (!prizeId) throw new AppError('Premio non valido');
    }
  }
  db.prepare('UPDATE test_mode SET contest_id = ?, started_at = ?, until = ?, started_by = ?, outcome = ?, prize_id = ?, uses = 0 WHERE id = 1').run(
    contest.id,
    now,
    until,
    actor,
    outcome,
    prizeId,
  );
  const how = contest.use_codes ? 'il touchscreen accetta solo codici di servizio' : `la giocata parte con un tocco (${OUTCOMES[outcome].toLowerCase()})`;
  logEvent(db, { type: 'test.start', actor, contestId: contest.id, level: 'warn', message: `Modalità prova attivata fino alle ${until.slice(11, 16)}: ${how}` }, now);
  return getTestMode(db, now);
}

export function stopTestMode(db, actor, now) {
  const t = getTestMode(db, now);
  db.prepare('UPDATE test_mode SET contest_id = NULL, started_at = NULL, until = NULL, started_by = NULL, outcome = NULL, prize_id = NULL, uses = 0 WHERE id = 1').run();
  if (t.active)
    logEvent(db, { type: 'test.stop', actor, contestId: t.contest_id, message: 'Modalità prova terminata: il touchscreen torna ad accettare i codici dei clienti' }, now);
  return getTestMode(db, now);
}

// ---------- Lotti di codici di servizio ----------

/** Tutti i codici esistenti (clienti e servizio): un codice non può mai valere per entrambi. */
export function allCodes(db) {
  return new Set([...db.prepare('SELECT code FROM codes').all(), ...db.prepare('SELECT code FROM service_codes').all()].map((r) => r.code));
}

export function createServiceBatch(db, contestId, input, actor, now, randomInt = crypto.randomInt) {
  const contest = getContest(db, contestId, now);
  if (!contest.use_codes) throw new AppError('Il concorso non usa i codici: in modalità prova la giocata parte con un tocco, senza codici di servizio', { code: 'NO_CODES' });
  const quantity = toInt(input.quantity ?? 3, { min: 1, max: 50, field: 'Quantità' });
  const outcome = OUTCOMES[input.outcome] ? input.outcome : null;
  if (!outcome) throw new AppError('Esito non valido');
  let prizeId = null;
  if (input.prize_id && contest.prize_mode === 'multi') {
    prizeId = db.prepare('SELECT id FROM prizes WHERE id = ? AND contest_id = ?').get(Number(input.prize_id), contest.id)?.id ?? null;
    if (!prizeId) throw new AppError('Premio non valido');
  }
  const n = db.prepare('SELECT COUNT(*) AS n FROM service_batches WHERE contest_id = ?').get(contest.id).n;
  const label = str(input.label, 80) || `Servizio ${n + 1}`;
  return tx(db, () => {
    const codes = drawCodes(quantity, allCodes(db), randomInt);
    const id = Number(
      db
        .prepare('INSERT INTO service_batches (contest_id, label, outcome, prize_id, quantity, created_at, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)')
        .run(contest.id, label, outcome, prizeId, quantity, now, actor).lastInsertRowid,
    );
    const ins = db.prepare('INSERT INTO service_codes (batch_id, contest_id, code) VALUES (?, ?, ?)');
    for (const c of codes) ins.run(id, contest.id, c);
    logEvent(
      db,
      { type: 'service.batch', actor, contestId: contest.id, message: `Creato lotto di servizio "${label}": ${quantity} codici, ${OUTCOMES[outcome].toLowerCase()}` },
      now,
    );
    return { id, label, quantity, codes };
  });
}

export function listServiceBatches(db, contestId) {
  const batches = db
    .prepare('SELECT b.*, p.name AS prize_name FROM service_batches b LEFT JOIN prizes p ON p.id = b.prize_id WHERE b.contest_id = ? ORDER BY b.id DESC')
    .all(contestId);
  const codes = db.prepare('SELECT batch_id, code, uses, last_used_at FROM service_codes WHERE contest_id = ? ORDER BY id').all(contestId);
  return batches.map((b) => ({ ...b, void: !!b.void_at, codes: codes.filter((c) => c.batch_id === b.id) }));
}

export function voidServiceBatch(db, contestId, batchId, actor, now) {
  const b = db.prepare('SELECT * FROM service_batches WHERE id = ? AND contest_id = ?').get(Number(batchId), Number(contestId));
  if (!b) throw notFound('Lotto di servizio');
  db.prepare('UPDATE service_batches SET void_at = ? WHERE id = ?').run(now, b.id);
  logEvent(db, { type: 'service.void', actor, contestId: b.contest_id, message: `Lotto di servizio "${b.label}" annullato` }, now);
}

export function deleteServiceBatch(db, contestId, batchId, actor, now) {
  const b = db.prepare('SELECT * FROM service_batches WHERE id = ? AND contest_id = ?').get(Number(batchId), Number(contestId));
  if (!b) throw notFound('Lotto di servizio');
  db.prepare('DELETE FROM service_batches WHERE id = ?').run(b.id);
  logEvent(db, { type: 'service.delete', actor, contestId: b.contest_id, message: `Lotto di servizio "${b.label}" eliminato (le giocate di prova restano nel registro)` }, now);
}

// ---------- Giocate di prova ----------

export const isServiceCode = (db, code) => !!db.prepare('SELECT 1 FROM service_codes WHERE code = ?').get(String(code ?? '').replace(/\s/g, ''));

/** Registra un codice di servizio usato senza modalità prova (rifiutato, nessun effetto). */
export function rejectServiceOutsideTest(db, code, source, now) {
  const k = db.prepare('SELECT * FROM service_codes WHERE code = ?').get(code);
  db.prepare("INSERT INTO service_plays (contest_id, batch_id, code, played_at, result, reason, source) VALUES (?, ?, ?, ?, 'rejected', 'TEST_MODE_OFF', ?)").run(
    k?.contest_id ?? null,
    k?.batch_id ?? null,
    code,
    now,
    source,
  );
}

/**
 * Giocata di prova (solo in modalità prova). Non brucia il codice, non usa momenti vincenti e non
 * conta nelle statistiche né nelle scorte: il premio erogato va rimesso nella pista.
 */
export function servicePlay(db, { code, source = 'touchscreen' }, now) {
  return tx(db, () => {
    const tm = getTestMode(db, now);
    if (!tm.active) throw new AppError('Modalità prova non attiva', { status: 409, code: 'TEST_OFF' });
    const contest = db.prepare('SELECT id, prize_mode, use_codes FROM contests WHERE id = ?').get(tm.contest_id);
    const raw = str(code, 32).replace(/\s/g, '');
    const record = (fields) =>
      Number(
        db
          .prepare(
            'INSERT INTO service_plays (contest_id, batch_id, code, played_at, result, reason, prize_id, delivery, source) VALUES (:contest, :batch, :code, :at, :result, :reason, :prize, :delivery, :source)',
          )
          .run({ contest: contest.id, batch: null, code: raw.slice(0, 12), at: now, reason: null, prize: null, delivery: null, source, ...fields }).lastInsertRowid,
      );
    const reject = (reason, batch = null) => ({ playId: record({ result: 'rejected', reason, batch }), result: 'rejected', reason });

    // Concorso senza codici: nessun codice, esito e premio scelti all'attivazione della prova.
    if (!contest.use_codes) {
      const tmRow = db.prepare('SELECT outcome, prize_id, uses FROM test_mode WHERE id = 1').get();
      const win = tmRow.outcome === 'win' || (tmRow.outcome === 'alternate' && tmRow.uses % 2 === 0);
      let prize = null;
      if (win && contest.prize_mode === 'multi') {
        prize = pickTestPrize(db, contest.id, tmRow.prize_id);
        if (!prize) return reject('NO_PRIZE_SLOTS');
      }
      db.prepare('UPDATE test_mode SET uses = uses + 1 WHERE id = 1').run();
      const playId = record({ code: '', result: win ? 'win' : 'lose', prize: prize?.id ?? null, delivery: win ? 'pending' : null });
      return { playId, contestId: contest.id, result: win ? 'win' : 'lose', prizeMode: contest.prize_mode, prize };
    }
    if (!/^\d{6}$/.test(raw)) return reject('CODE_FORMAT');
    const k = db.prepare('SELECT * FROM service_codes WHERE code = ?').get(raw);
    if (!k || k.contest_id !== contest.id) {
      // Un codice cliente non viene né bruciato né registrato tra le giocate dei clienti.
      return reject(db.prepare('SELECT 1 FROM codes WHERE code = ?').get(raw) ? 'CUSTOMER_CODE' : 'CODE_INVALID');
    }
    const batch = db.prepare('SELECT * FROM service_batches WHERE id = ?').get(k.batch_id);
    if (batch.void_at) return reject('BATCH_VOID', batch.id);

    const win = batch.outcome === 'win' || (batch.outcome === 'alternate' && batch.uses % 2 === 0);
    let prize = null;
    if (win && contest.prize_mode === 'multi') {
      prize = pickTestPrize(db, contest.id, batch.prize_id);
      if (!prize) return reject('NO_PRIZE_SLOTS', batch.id);
    }
    db.prepare('UPDATE service_codes SET uses = uses + 1, last_used_at = ? WHERE id = ?').run(now, k.id);
    db.prepare('UPDATE service_batches SET uses = uses + 1 WHERE id = ?').run(batch.id);
    const playId = record({ batch: batch.id, result: win ? 'win' : 'lose', prize: prize?.id ?? null, delivery: win ? 'pending' : null });
    return { playId, contestId: contest.id, result: win ? 'win' : 'lose', prizeMode: contest.prize_mode, prize };
  });
}

/** Premio da erogare in prova: quello indicato, oppure a rotazione il meno provato tra i premi con piste attive. */
function pickTestPrize(db, contestId, prizeId) {
  const sql = `SELECT p.id, p.name FROM prizes p
      WHERE p.contest_id = :contest ${prizeId ? 'AND p.id = :prize' : ''}
        AND EXISTS (SELECT 1 FROM prize_slots ps JOIN machine_slots s ON s.row_idx = ps.row_idx AND s.col_idx = ps.col_idx
                     WHERE ps.prize_id = p.id AND ps.contest_id = p.contest_id AND s.enabled = 1 AND s.capacity > 0)
      ORDER BY (SELECT COUNT(*) FROM service_plays sp WHERE sp.prize_id = p.id AND sp.result = 'win'), p.sort, p.id LIMIT 1`;
  return db.prepare(sql).get(prizeId ? { contest: contestId, prize: prizeId } : { contest: contestId }) ?? null;
}

export function setServiceDelivery(db, playId, { status, slot, note }, now) {
  db.prepare('UPDATE service_plays SET delivery = ?, delivered_at = ?, slot_code = COALESCE(?, slot_code), note = COALESCE(?, note) WHERE id = ?').run(
    status,
    status === 'delivered' ? now : null,
    slot ?? null,
    note ?? null,
    Number(playId),
  );
}

export function listServicePlays(db, contestId, limit = 300) {
  return db
    .prepare(
      `SELECT sp.*, b.label AS batch_label, p.name AS prize_name FROM service_plays sp
         LEFT JOIN service_batches b ON b.id = sp.batch_id LEFT JOIN prizes p ON p.id = sp.prize_id
        WHERE sp.contest_id = ? ORDER BY sp.id DESC LIMIT ?`,
    )
    .all(Number(contestId), limit)
    .map((r) => ({ ...r, reason_text: r.reason ? (SERVICE_REASONS[r.reason] ?? r.reason) : null }));
}
