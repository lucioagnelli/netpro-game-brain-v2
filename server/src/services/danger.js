import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { tx, logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { dayOf } from '../time.js';
import { getContest } from './contests.js';
import { replanRemaining } from './plan.js';
import { getTestMode, stopTestMode } from './service.js';

/**
 * Operazioni straordinarie su un concorso, anche già iniziato:
 *  - replan: nuovo piano per i premi non ancora vinti (giocate e vincite restano);
 *  - reset:  azzera giocate e piano (concorsi di prova o demo), il concorso torna modificabile;
 *  - delete: elimina il concorso con tutti i suoi dati.
 * Ogni operazione va confermata con un codice di controllo monouso (valido 5 minuti, 3 tentativi),
 * legato a utente, concorso, operazione e alla situazione del concorso al momento della richiesta.
 * Prima di eseguirla viene salvata una copia di sicurezza del database.
 */
export const ACTIONS = {
  replan: 'Ripianifica i premi non vinti',
  reset: 'Azzera il concorso',
  delete: 'Elimina il concorso',
};
const TTL_MS = 5 * 60_000;
const MAX_TRIES = 3;
const ALPHABET = 'ACDEFHJKLMNPRTUVWXY34679'; // senza caratteri confondibili (0/O, 1/I, 5/S, 8/B…)
const KEEP_BACKUPS = 10;

const challenges = new Map();
const keyOf = (user, contestId, action) => `${user}|${contestId}|${action}`;
const normalize = (s) => String(s ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '');

/** Situazione del concorso: cosa verrebbe toccato dall'operazione. */
export function impact(db, contestId, now) {
  const c = getContest(db, contestId, now);
  const one = (sql) => db.prepare(sql).get(c.id);
  const plays = one(
    `SELECT COUNT(*) AS plays, COALESCE(MAX(id), 0) AS max_id, SUM(result = 'win') AS wins, SUM(result = 'lose') AS losses,
            SUM(result = 'rejected') AS rejected, SUM(delivery = 'delivered') AS delivered, SUM(delivery = 'pending') AS pending,
            MIN(played_at) AS first_at, MAX(played_at) AS last_at
       FROM plays WHERE contest_id = ?`,
  );
  const moments = one('SELECT COUNT(*) AS total, SUM(play_id IS NOT NULL) AS won FROM winning_moments WHERE contest_id = ?');
  const codes = one("SELECT COUNT(*) AS total, SUM(status = 'used') AS used FROM codes WHERE contest_id = ?");
  const loads = one('SELECT COUNT(*) AS n, COALESCE(SUM(quantity), 0) AS pieces FROM stock_loads WHERE contest_id = ?');
  const today = dayOf(now);
  return {
    contest: { id: c.id, code: c.code, name: c.name, status: c.status, start_date: c.start_date, end_date: c.end_date, total_prizes: c.total_prizes },
    started: c.start_date <= today,
    ended: c.end_date < today,
    plan_generated: !!c.plan_generated_at,
    plays: plays.plays,
    wins: plays.wins ?? 0,
    losses: plays.losses ?? 0,
    rejected: plays.rejected ?? 0,
    delivered: plays.delivered ?? 0,
    pending: plays.pending ?? 0,
    first_play_at: plays.first_at,
    last_play_at: plays.last_at,
    moments: moments.total ?? 0,
    moments_won: moments.won ?? 0,
    remaining_prizes: c.total_prizes - (moments.won ?? 0),
    codes: codes.total ?? 0,
    codes_used: codes.used ?? 0,
    loads: loads.n,
    loaded_pieces: loads.pieces,
    test_mode: getTestMode(db, now).contest_id === c.id,
    fingerprint: `${plays.plays}|${plays.max_id}|${moments.won ?? 0}|${moments.total ?? 0}|${c.updated_at}|${c.plan_generated_at ?? ''}`,
  };
}

function precheck(action, imp) {
  if (action === 'replan') {
    if (!imp.plan_generated) throw new AppError('Il piano vincite non è ancora stato generato: generalo dalla scheda Piano vincite');
    if (imp.ended) throw new AppError('Il concorso è concluso: non si può ripianificare');
    if (imp.remaining_prizes <= 0) throw new AppError('Tutti i premi del concorso sono già stati vinti');
  }
}

function checkMachine(machine, imp, action) {
  const st = machine?.status?.();
  if (st && (st.busy || st.queue > 0)) throw new AppError('La macchina sta erogando un premio: riprova tra qualche secondo', { status: 409, code: 'MACHINE_BUSY' });
  if (action !== 'replan' && imp.pending > 0) {
    throw new AppError(`${imp.pending} premi sono ancora in erogazione: attendi che la macchina finisca`, { status: 409, code: 'DELIVERY_PENDING' });
  }
}

/** Primo passo: riepilogo dell'operazione e codice di controllo da trascrivere. */
export function createChallenge(db, { contestId, action, user, options = {}, now, machine = null }) {
  if (!ACTIONS[action]) throw new AppError('Operazione non valida');
  const imp = impact(db, contestId, now);
  precheck(action, imp);
  checkMachine(machine, imp, action);
  const code = Array.from({ length: 6 }, () => ALPHABET[crypto.randomInt(ALPHABET.length)]).join('');
  const opts = action === 'reset' ? { free_codes: options.free_codes !== false, clear_loads: options.clear_loads !== false } : {};
  challenges.set(keyOf(user, imp.contest.id, action), { code, expires: Date.now() + TTL_MS, tries: 0, fingerprint: imp.fingerprint, options: opts });
  const { fingerprint, ...shown } = imp;
  return { action, label: ACTIONS[action], code, expires_in_s: TTL_MS / 1000, options: opts, impact: shown };
}

/** Copia di sicurezza dell'intero database (VACUUM INTO), con rotazione delle ultime copie. */
export function backupDatabase(db, dir, label, now) {
  fs.mkdirSync(dir, { recursive: true });
  const size = db.prepare('PRAGMA page_count').get().page_count * db.prepare('PRAGMA page_size').get().page_size;
  const st = fs.statfsSync(dir);
  if (st.bavail * st.bsize < size * 1.5 + 50 * 1024 ** 2) throw new AppError('Spazio su disco insufficiente per la copia di sicurezza: operazione annullata', { status: 507, code: 'NO_SPACE' });
  const stamp = now.replace(/[-:]/g, '').replace(' ', '-').slice(0, 15); // ora locale del Raspberry
  const file = path.join(dir, `npgb-${stamp}-${label.replace(/[^\w.-]+/g, '_')}.sqlite`);
  db.prepare('VACUUM INTO ?').run(file);
  const old = fs
    .readdirSync(dir)
    .filter((f) => /^npgb-\d{8}-\d{6}-.*\.sqlite$/.test(f))
    .sort()
    .reverse()
    .slice(KEEP_BACKUPS);
  for (const f of old) fs.rmSync(path.join(dir, f), { force: true });
  return path.basename(file);
}

/** Impedisce che i numeri delle giocate eliminate vengano riusati (il monitoraggio li usa come chiave). */
function raisePlayIdFloor(db, contestId) {
  const max = db.prepare('SELECT COALESCE(MAX(id), 0) AS n FROM plays').get().n;
  db.prepare("INSERT INTO sync_counter (name, value) VALUES ('plays_id_floor', ?) ON CONFLICT (name) DO UPDATE SET value = MAX(value, excluded.value)").run(max);
  db.prepare('UPDATE winning_moments SET play_id = NULL, assigned_at = NULL WHERE contest_id = ?').run(contestId);
  return db.prepare('DELETE FROM plays WHERE contest_id = ?').run(contestId).changes;
}

/** Secondo passo: verifica del codice, copia di sicurezza, esecuzione. */
export function confirmChallenge(db, { contestId, action, user, code, now, machine = null, backupDir = null }) {
  if (!ACTIONS[action]) throw new AppError('Operazione non valida');
  const c = getContest(db, contestId, now);
  const key = keyOf(user, c.id, action);
  const ch = challenges.get(key);
  if (!ch || ch.expires < Date.now()) {
    challenges.delete(key);
    throw new AppError('Codice di controllo scaduto o non richiesto: richiedine uno nuovo', { code: 'CHALLENGE_EXPIRED' });
  }
  if (normalize(code) !== ch.code) {
    ch.tries++;
    if (ch.tries >= MAX_TRIES) {
      challenges.delete(key);
      throw new AppError('Codice di controllo errato per 3 volte: operazione annullata, richiedi un nuovo codice', { code: 'CHALLENGE_EXPIRED' });
    }
    throw new AppError(`Codice di controllo errato (tentativi rimasti: ${MAX_TRIES - ch.tries})`, { code: 'CHALLENGE_WRONG' });
  }
  challenges.delete(key); // monouso
  const before = impact(db, c.id, now);
  if (before.fingerprint !== ch.fingerprint) {
    throw new AppError('Nel frattempo la situazione del concorso è cambiata (nuove giocate o modifiche): richiedi un nuovo codice e ricontrolla il riepilogo', { status: 409, code: 'CHANGED' });
  }
  precheck(action, before);
  checkMachine(machine, before, action);
  const backup = backupDir ? backupDatabase(db, backupDir, `prima-${action}-${c.code}`, now) : null;

  return tx(db, () => {
    const imp = impact(db, c.id, now);
    if (imp.fingerprint !== ch.fingerprint) throw new AppError('Nel frattempo la situazione del concorso è cambiata: richiedi un nuovo codice', { status: 409, code: 'CHANGED' });
    const data = { code: c.code, name: c.name, plays: imp.plays, wins: imp.wins, codes_used: imp.codes_used, backup };
    if (action === 'replan') {
      const r = replanRemaining(db, c.id, user, now);
      logEvent(db, { type: 'contest.replanned', actor: user, contestId: c.id, level: 'warn', message: `Operazione straordinaria confermata con codice di controllo: ${r.message}`, data: { ...data, ...r.data } }, now);
      return { ok: true, action, backup, message: r.message };
    }
    if (action === 'reset') {
      db.prepare('DELETE FROM winning_moments WHERE contest_id = ?').run(c.id);
      const plays = raisePlayIdFloor(db, c.id);
      const freed = ch.options.free_codes
        ? db.prepare("UPDATE codes SET status = 'available', used_at = NULL, play_id = NULL WHERE contest_id = ? AND status = 'used'").run(c.id).changes
        : 0;
      const loads = ch.options.clear_loads ? db.prepare('DELETE FROM stock_loads WHERE contest_id = ?').run(c.id).changes : 0;
      db.prepare('UPDATE contests SET plan_generated_at = NULL, updated_at = ? WHERE id = ?').run(now, c.id);
      const message = `Concorso ${c.code} azzerato: eliminate ${plays} giocate e il piano vincite (${imp.moments} momenti)${freed ? `, ${freed} codici usati tornati validi` : ''}${loads ? `, ${loads} carichi eliminati (scorte da registrare di nuovo)` : ''}`;
      logEvent(db, { type: 'contest.reset', actor: user, contestId: c.id, level: 'warn', message: `Operazione straordinaria confermata con codice di controllo: ${message}`, data: { ...data, freed, loads } }, now);
      return { ok: true, action, backup, message };
    }
    // delete
    if (imp.test_mode) stopTestMode(db, user, now);
    db.prepare('DELETE FROM winning_moments WHERE contest_id = ?').run(c.id);
    const plays = raisePlayIdFloor(db, c.id);
    db.prepare('DELETE FROM contests WHERE id = ?').run(c.id);
    const message = `Concorso ${c.code} (${c.name}) eliminato con ${plays} giocate, ${imp.moments} momenti vincenti e ${imp.codes} codici`;
    logEvent(db, { type: 'contest.deleted', actor: user, level: 'warn', message: `Operazione straordinaria confermata con codice di controllo: ${message}`, data }, now);
    return { ok: true, action, backup, message, files: [c.cover_file, c.win_file, c.lose_file].filter(Boolean) };
  });
}

/** Solo per i test. */
export function _resetChallenges() {
  challenges.clear();
}
