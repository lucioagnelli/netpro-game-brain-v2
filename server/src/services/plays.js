import { tx, logEvent, pick } from '../db.js';
import { AppError, notFound, str } from '../errors.js';
import { dayOf } from '../time.js';

// Numero della nuova giocata: mai riusato, anche dopo l'eliminazione delle giocate di un concorso
// (il monitoraggio identifica le giocate con questo numero).
const NEXT_ID = "(SELECT MAX(COALESCE((SELECT MAX(id) FROM plays), 0), COALESCE((SELECT value FROM sync_counter WHERE name = 'plays_id_floor'), 0)) + 1)";
import { activeContest, getContest } from './contests.js';

export const REASONS = {
  CODE_FORMAT: 'Codice non nel formato a 6 cifre',
  CODE_INVALID: 'Codice inesistente per questo concorso',
  CODE_USED: 'Codice già utilizzato',
  CODE_VOID: 'Codice annullato',
};

/**
 * Momento vincente da assegnare adesso: il più vecchio già scaduto e non ancora vinto.
 * Con rollover 'same_day' valgono solo i momenti di oggi (quelli dei giorni precedenti decadono).
 */
function dueMoment(db, contest, now) {
  const sameDay = contest.rollover === 'same_day' ? 'AND substr(win_at, 1, 10) = :today' : '';
  const sql = `SELECT id, win_at, prize_id FROM winning_moments
      WHERE contest_id = :id AND play_id IS NULL AND win_at <= :now ${sameDay}
      ORDER BY win_at, id LIMIT 1`;
  return db.prepare(sql).get(pick(sql, { id: contest.id, now, today: dayOf(now) }));
}

/**
 * Esegue una giocata con un codice. Tutto avviene in una transazione IMMEDIATE:
 * due giocate contemporanee non possono vincere lo stesso momento né usare lo stesso codice.
 * NB: la modalità di ingaggio dal punto vendita è ancora da definire; questa è la logica di base.
 */
export function play(db, { code, source = 'api' }, now) {
  return tx(db, () => {
    const contest = activeContest(db, now);
    if (!contest) throw new AppError('Nessun concorso in corso oggi', { status: 409, code: 'NO_CONTEST' });
    if (!contest.plan_generated_at) throw new AppError('Il piano vincite del concorso non è stato generato', { status: 409, code: 'NO_PLAN' });

    // Concorso senza codici: la giocata parte con un tocco dello schermo.
    if (!contest.use_codes) return playWithoutCode(db, contest, source, now);

    const raw = str(code, 32).replace(/\s/g, '');
    const reject = (reason, codeId = null) => {
      const id = Number(
        db
          .prepare(`INSERT INTO plays (id, contest_id, played_at, code, code_id, result, reason, source) VALUES (${NEXT_ID}, ?, ?, ?, ?, 'rejected', ?, ?)`)
          .run(contest.id, now, raw.slice(0, 12), codeId, reason, source).lastInsertRowid,
      );
      return { playId: id, contestId: contest.id, result: 'rejected', reason, message: REASONS[reason] };
    };

    if (!/^\d{6}$/.test(raw)) return reject('CODE_FORMAT');
    const k = db.prepare('SELECT * FROM codes WHERE code = ?').get(raw);
    if (!k || k.contest_id !== contest.id) return reject('CODE_INVALID');
    if (k.status === 'used') return reject('CODE_USED', k.id);
    if (k.status === 'void') return reject('CODE_VOID', k.id);

    const moment = dueMoment(db, contest, now);
    const result = moment ? 'win' : 'lose';
    const playId = Number(
      db
        .prepare(`INSERT INTO plays (id, contest_id, played_at, code, code_id, result, moment_id, delivery, source) VALUES (${NEXT_ID}, ?, ?, ?, ?, ?, ?, ?, ?)`)
        .run(contest.id, now, raw, k.id, result, moment?.id ?? null, moment ? 'pending' : null, source).lastInsertRowid,
    );
    db.prepare("UPDATE codes SET status = 'used', used_at = ?, play_id = ? WHERE id = ?").run(now, playId, k.id);
    if (moment) db.prepare('UPDATE winning_moments SET play_id = ?, assigned_at = ? WHERE id = ?').run(playId, now, moment.id);
    const prize = moment?.prize_id ? db.prepare('SELECT id, name FROM prizes WHERE id = ?').get(moment.prize_id) : null;
    return {
      playId,
      contestId: contest.id,
      result,
      momentId: moment?.id ?? null,
      winAt: moment?.win_at ?? null,
      prizeMode: contest.prize_mode,
      prize: prize ? { id: prize.id, name: prize.name } : null,
    };
  });
}

/** Secondi da attendere prima della prossima giocata senza codice (0 = si può giocare). */
export function pauseLeft(db, contest, now) {
  if (contest.use_codes || !contest.play_pause_s) return 0;
  const last = db.prepare("SELECT MAX(played_at) AS t FROM plays WHERE contest_id = ? AND result != 'rejected'").get(contest.id).t;
  if (!last) return 0;
  const elapsed = (new Date(now.replace(' ', 'T')) - new Date(last.replace(' ', 'T'))) / 1000;
  return Math.max(0, Math.ceil(contest.play_pause_s - elapsed));
}

/** Giocata senza codice (avvio con un tocco): stessa assegnazione dei momenti vincenti, nessun codice bruciato. */
function playWithoutCode(db, contest, source, now) {
  const wait = pauseLeft(db, contest, now);
  if (wait > 0) throw new AppError(`Attendere ${wait} secondi prima della prossima giocata`, { status: 429, code: 'PLAY_PAUSE', details: { seconds: wait } });
  const moment = dueMoment(db, contest, now);
  const result = moment ? 'win' : 'lose';
  const playId = Number(
    db
      .prepare(`INSERT INTO plays (id, contest_id, played_at, code, code_id, result, moment_id, delivery, source) VALUES (${NEXT_ID}, ?, ?, NULL, NULL, ?, ?, ?, ?)`)
      .run(contest.id, now, result, moment?.id ?? null, moment ? 'pending' : null, source).lastInsertRowid,
  );
  if (moment) db.prepare('UPDATE winning_moments SET play_id = ?, assigned_at = ? WHERE id = ?').run(playId, now, moment.id);
  const prize = moment?.prize_id ? db.prepare('SELECT id, name FROM prizes WHERE id = ?').get(moment.prize_id) : null;
  return {
    playId,
    contestId: contest.id,
    result,
    momentId: moment?.id ?? null,
    winAt: moment?.win_at ?? null,
    prizeMode: contest.prize_mode,
    prize: prize ? { id: prize.id, name: prize.name } : null,
  };
}

/** Verifica senza scrivere nulla: una giocata adesso sarebbe vincente? */
export function checkNow(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const active = activeContest(db, now);
  if (!active || active.id !== contest.id) return { active: false, wouldWin: false };
  const moment = dueMoment(db, contest, now);
  return { active: true, planned: !!contest.plan_generated_at, wouldWin: !!moment, dueSince: moment?.win_at ?? null };
}

const DELIVERY = ['pending', 'delivered', 'failed'];

/** Esito dell'erogazione del premio (dal servizio macchina o manuale dall'operatore). */
export function setDelivery(db, playId, { status, slot, note }, actor, now) {
  if (!DELIVERY.includes(status)) throw new AppError('Stato di consegna non valido');
  return tx(db, () => {
    const p = db.prepare('SELECT * FROM plays WHERE id = ?').get(Number(playId));
    if (!p) throw notFound('Giocata');
    if (p.result !== 'win') throw new AppError('Solo le giocate vincenti hanno una consegna');
    db.prepare('UPDATE plays SET delivery = ?, delivered_at = ?, slot_code = COALESCE(?, slot_code), note = COALESCE(?, note) WHERE id = ?').run(
      status,
      status === 'delivered' ? now : null,
      slot ? str(slot, 6) : null,
      note ? str(note, 500) : null,
      p.id,
    );
    logEvent(db, { type: 'play.delivery', actor, contestId: p.contest_id, level: status === 'failed' ? 'warn' : 'info', message: `Giocata #${p.id}: consegna ${{ pending: 'in attesa', delivered: 'avvenuta', failed: 'non riuscita' }[status]}` }, now);
    return db.prepare('SELECT * FROM plays WHERE id = ?').get(p.id);
  });
}

export function listPlays(db, contestId, { page = 1, pageSize = 50, result = '', date = '', q = '' } = {}) {
  const where = ['p.contest_id = :id'];
  if (['win', 'lose', 'rejected'].includes(result)) where.push('p.result = :result');
  if (result === 'pending') where.push("p.delivery IN ('pending', 'failed')");
  if (date) where.push('substr(p.played_at, 1, 10) = :date');
  if (q) where.push('p.code LIKE :q');
  const params = { id: Number(contestId), result, date, q: `%${q}%` };
  const countSql = `SELECT COUNT(*) AS n FROM plays p WHERE ${where.join(' AND ')}`;
  const total = db.prepare(countSql).get(pick(countSql, params)).n;
  const size = Math.min(Math.max(Number(pageSize) || 50, 10), 500);
  const p = Math.max(Number(page) || 1, 1);
  const sql = `SELECT p.*, m.win_at, z.name AS prize FROM plays p LEFT JOIN winning_moments m ON m.id = p.moment_id
      LEFT JOIN prizes z ON z.id = m.prize_id
      WHERE ${where.join(' AND ')}
      ORDER BY p.id DESC LIMIT :limit OFFSET :offset`;
  const rows = db.prepare(sql).all(pick(sql, { ...params, limit: size, offset: (p - 1) * size }));
  return { total, page: p, pageSize: size, rows };
}

export function exportPlays(db, contestId) {
  return db
    .prepare(
      `SELECT p.*, m.win_at, z.name AS prize FROM plays p LEFT JOIN winning_moments m ON m.id = p.moment_id
         LEFT JOIN prizes z ON z.id = m.prize_id WHERE p.contest_id = ? ORDER BY p.id`,
    )
    .all(Number(contestId));
}

