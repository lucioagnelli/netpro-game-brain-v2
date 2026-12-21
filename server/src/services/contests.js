import crypto from 'node:crypto';
import { tx, logEvent } from '../db.js';
import { AppError, notFound, toInt, str } from '../errors.js';
import { isDate, isTime, timeToSec, dayOf, hhmm } from '../time.js';

export const DEFAULT_HOURS = [
  { weekday: 1, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 2, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 3, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 4, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 5, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 6, closed: false, open_time: '09:00', close_time: '21:00' },
  { weekday: 7, closed: false, open_time: '10:00', close_time: '20:00' },
];

/** bozza: piano non generato; programmato / in_corso / concluso in base alle date. */
export function contestStatus(c, now) {
  const today = dayOf(now);
  if (c.end_date < today) return 'ended';
  if (!c.plan_generated_at) return 'draft';
  if (c.start_date > today) return 'scheduled';
  return 'running';
}

function randomCode(year) {
  const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  let s = '';
  for (let i = 0; i < 5; i++) s += alphabet[crypto.randomInt(alphabet.length)];
  return `NPGB-${year}-${s}`;
}

function validate(input) {
  const c = {
    code: str(input.code, 32).toUpperCase(),
    name: str(input.name, 120),
    venue: str(input.venue, 120),
    city: str(input.city, 80),
    address: str(input.address, 200),
    start_date: str(input.start_date, 10),
    end_date: str(input.end_date, 10),
    total_prizes: toInt(input.total_prizes, { min: 0, max: 1_000_000, field: 'Numero premi' }),
    notes: str(input.notes, 4000),
    use_codes: input.use_codes === undefined || input.use_codes === null ? 1 : input.use_codes === false || input.use_codes === 0 || input.use_codes === '0' ? 0 : 1,
    play_pause_s: toInt(input.play_pause_s ?? 0, { min: 0, max: 3600, field: 'Pausa tra due giocate' }),
  };
  if (c.code && !/^[A-Z0-9][A-Z0-9_-]{2,31}$/.test(c.code)) {
    throw new AppError('Codice concorso: 3-32 caratteri tra lettere, numeri, - e _');
  }
  if (!c.name) throw new AppError('Inserire il nome del concorso');
  if (!c.venue) throw new AppError('Inserire il centro commerciale');
  if (!isDate(c.start_date) || !isDate(c.end_date)) throw new AppError('Date di inizio e fine non valide');
  if (c.end_date < c.start_date) throw new AppError('La data di fine è precedente alla data di inizio');
  return c;
}

function checkOverlap(db, c, excludeId = 0) {
  const other = db
    .prepare('SELECT code, name, start_date, end_date FROM contests WHERE start_date <= ? AND end_date >= ? AND id != ? LIMIT 1')
    .get(c.end_date, c.start_date, excludeId);
  if (other) {
    throw new AppError(
      `Le date si sovrappongono al concorso "${other.name}" (${other.start_date} → ${other.end_date}): i concorsi non possono essere contemporanei`,
      { code: 'OVERLAP' },
    );
  }
}

const SUMMARY_SQL = `
  SELECT c.*,
    (SELECT COUNT(*) FROM plays p WHERE p.contest_id = c.id AND p.result != 'rejected') AS plays,
    (SELECT COUNT(*) FROM plays p WHERE p.contest_id = c.id AND p.result = 'win') AS wins,
    (SELECT COUNT(*) FROM winning_moments m WHERE m.contest_id = c.id) AS moments,
    (SELECT COUNT(*) FROM codes k WHERE k.contest_id = c.id) AS codes
  FROM contests c`;

const decorate = (c, now) => (c ? { ...c, use_codes: c.use_codes !== 0 && c.use_codes !== false, status: contestStatus(c, now) } : c);

export function listContests(db, now) {
  return db.prepare(`${SUMMARY_SQL} ORDER BY c.start_date DESC`).all().map((c) => decorate(c, now));
}

export function getContest(db, id, now) {
  const c = db.prepare(`${SUMMARY_SQL} WHERE c.id = ?`).get(Number(id));
  if (!c) throw notFound('Concorso');
  return decorate(c, now);
}

/** Il concorso in corso oggi (al massimo uno, perché non si sovrappongono). */
export function activeContest(db, now) {
  const today = dayOf(now);
  return decorate(db.prepare(`${SUMMARY_SQL} WHERE c.start_date <= ? AND c.end_date >= ?`).get(today, today), now) ?? null;
}

export function nextContest(db, now) {
  return decorate(db.prepare(`${SUMMARY_SQL} WHERE c.start_date > ? ORDER BY c.start_date LIMIT 1`).get(dayOf(now)), now) ?? null;
}

export function createContest(db, input, actor, now) {
  const c = validate(input);
  if (!c.code) {
    do c.code = randomCode(c.start_date.slice(0, 4));
    while (db.prepare('SELECT 1 FROM contests WHERE code = ?').get(c.code));
  }
  if (db.prepare('SELECT 1 FROM contests WHERE code = ?').get(c.code)) throw new AppError(`Il codice ${c.code} è già usato`);
  checkOverlap(db, c);
  return tx(db, () => {
    const { lastInsertRowid } = db
      .prepare(
        `INSERT INTO contests (code, name, venue, city, address, start_date, end_date, total_prizes, notes, use_codes, play_pause_s, created_at, updated_at)
         VALUES (:code, :name, :venue, :city, :address, :start_date, :end_date, :total_prizes, :notes, :use_codes, :play_pause_s, :now, :now)`,
      )
      .run({ ...c, now });
    const id = Number(lastInsertRowid);
    const ins = db.prepare('INSERT INTO contest_hours (contest_id, weekday, closed, open_time, close_time) VALUES (?, ?, ?, ?, ?)');
    for (const h of input.hours ?? DEFAULT_HOURS) ins.run(id, h.weekday, h.closed ? 1 : 0, h.open_time, h.close_time);
    logEvent(db, { type: 'contest.created', actor, contestId: id, message: `Concorso ${c.code} creato` }, now);
    return getContest(db, id, now);
  });
}

export function updateContest(db, id, input, actor, now) {
  const prev = getContest(db, id, now);
  const c = validate({ ...prev, ...input });
  if (!c.code) c.code = prev.code;
  // Con premi diversi per pista il totale è la somma delle quantità dei premi.
  if (prev.prize_mode === 'multi') c.total_prizes = prev.total_prizes;
  if (c.code !== prev.code && db.prepare('SELECT 1 FROM contests WHERE code = ? AND id != ?').get(c.code, prev.id)) {
    throw new AppError(`Il codice ${c.code} è già usato`);
  }
  if (prev.plan_generated_at) {
    for (const [f, label] of [['start_date', 'la data di inizio'], ['end_date', 'la data di fine'], ['total_prizes', 'il numero di premi']]) {
      if (c[f] !== prev[f]) throw new AppError(`Piano vincite già generato: per cambiare ${label} bisogna prima annullare il piano`, { code: 'PLAN_LOCKED' });
    }
  }
  // Con giocate già registrate il modo di avvio non si cambia più (registro e statistiche resterebbero incoerenti).
  if (c.use_codes !== (prev.use_codes ? 1 : 0) && db.prepare('SELECT 1 FROM plays WHERE contest_id = ? LIMIT 1').get(prev.id)) {
    throw new AppError('Il concorso ha già delle giocate: non si può più cambiare il modo di avvio della giocata (con o senza codice). Per cambiarlo bisogna prima azzerare il concorso.', { code: 'PLAY_MODE_LOCKED' });
  }
  checkOverlap(db, c, prev.id);
  tx(db, () => {
    db.prepare(
      `UPDATE contests SET code=:code, name=:name, venue=:venue, city=:city, address=:address, start_date=:start_date,
        end_date=:end_date, total_prizes=:total_prizes, notes=:notes, use_codes=:use_codes, play_pause_s=:play_pause_s, updated_at=:now WHERE id=:id`,
    ).run({ ...c, now, id: prev.id });
    // Ripartizione manuale su giorni non più compresi nel concorso: va eliminata.
    db.prepare('DELETE FROM plan_days WHERE contest_id = ? AND (date < ? OR date > ?)').run(prev.id, c.start_date, c.end_date);
    logEvent(db, { type: 'contest.updated', actor, contestId: prev.id, message: `Dati del concorso ${c.code} aggiornati` }, now);
    if (c.use_codes !== (prev.use_codes ? 1 : 0)) {
      logEvent(db, { type: 'contest.play_mode', actor, contestId: prev.id, level: 'warn', message: c.use_codes ? 'Avvio della giocata: con codice di gioco' : 'Avvio della giocata: con un tocco dello schermo, senza codice' }, now);
    }
  });
  return getContest(db, prev.id, now);
}

export function deleteContest(db, id, actor, now) {
  const c = getContest(db, id, now);
  if (c.plays > 0 || db.prepare('SELECT 1 FROM plays WHERE contest_id = ? LIMIT 1').get(c.id)) {
    throw new AppError('Il concorso ha delle giocate registrate e non può essere eliminato');
  }
  tx(db, () => {
    db.prepare('DELETE FROM contests WHERE id = ?').run(c.id);
    logEvent(db, { type: 'contest.deleted', actor, message: `Concorso ${c.code} (${c.name}) eliminato`, data: { id: c.id } }, now);
  });
}

// ---------- Orari di apertura ----------

export function getSchedule(db, contestId) {
  const weekly = db.prepare('SELECT weekday, closed, open_time, close_time FROM contest_hours WHERE contest_id = ? ORDER BY weekday').all(contestId);
  const byDay = new Map(weekly.map((h) => [h.weekday, h]));
  return {
    weekly: DEFAULT_HOURS.map((d) => {
      const h = byDay.get(d.weekday);
      return h ? { weekday: h.weekday, closed: !!h.closed, open_time: hhmm(h.open_time), close_time: hhmm(h.close_time) } : { ...d, closed: true };
    }),
    exceptions: db
      .prepare('SELECT id, date, closed, open_time, close_time, note FROM contest_exceptions WHERE contest_id = ? ORDER BY date')
      .all(contestId)
      .map((e) => ({ ...e, closed: !!e.closed, open_time: hhmm(e.open_time), close_time: hhmm(e.close_time) })),
  };
}

function checkRange(open, close, label) {
  if (!isTime(open) || !isTime(close)) throw new AppError(`${label}: orari non validi (formato HH:MM)`);
  if (timeToSec(close) <= timeToSec(open)) throw new AppError(`${label}: la chiusura deve essere dopo l'apertura`);
}

export function saveSchedule(db, id, input, actor, now) {
  const c = getContest(db, id, now);
  if (c.plan_generated_at) throw new AppError('Piano vincite già generato: per cambiare gli orari bisogna prima annullare il piano', { code: 'PLAN_LOCKED' });
  const weekly = input.weekly ?? [];
  if (weekly.length !== 7) throw new AppError('Indicare gli orari di tutti i giorni della settimana');
  const names = ['', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
  for (const h of weekly) {
    if (!(h.weekday >= 1 && h.weekday <= 7)) throw new AppError('Giorno della settimana non valido');
    if (!h.closed) checkRange(h.open_time, h.close_time, names[h.weekday]);
  }
  const exceptions = (input.exceptions ?? []).map((e) => ({ ...e, note: str(e.note, 200) }));
  const dates = new Set();
  for (const e of exceptions) {
    if (!isDate(e.date)) throw new AppError('Data di eccezione non valida');
    if (e.date < c.start_date || e.date > c.end_date) throw new AppError(`L'eccezione del ${e.date} è fuori dal periodo del concorso`);
    if (dates.has(e.date)) throw new AppError(`Due eccezioni per il giorno ${e.date}`);
    dates.add(e.date);
    if (!e.closed) checkRange(e.open_time, e.close_time, `Eccezione del ${e.date}`);
  }
  tx(db, () => {
    db.prepare('DELETE FROM contest_hours WHERE contest_id = ?').run(c.id);
    const ih = db.prepare('INSERT INTO contest_hours (contest_id, weekday, closed, open_time, close_time) VALUES (?, ?, ?, ?, ?)');
    for (const h of weekly) ih.run(c.id, h.weekday, h.closed ? 1 : 0, h.closed ? null : h.open_time, h.closed ? null : h.close_time);
    db.prepare('DELETE FROM contest_exceptions WHERE contest_id = ?').run(c.id);
    const ie = db.prepare('INSERT INTO contest_exceptions (contest_id, date, closed, open_time, close_time, note) VALUES (?, ?, ?, ?, ?, ?)');
    for (const e of exceptions) ie.run(c.id, e.date, e.closed ? 1 : 0, e.closed ? null : e.open_time, e.closed ? null : e.close_time, e.note);
    logEvent(db, { type: 'contest.hours', actor, contestId: c.id, message: `Orari aggiornati (${exceptions.length} eccezioni)` }, now);
  });
  return getSchedule(db, c.id);
}

export function listEvents(db, contestId, limit = 200) {
  return db.prepare('SELECT * FROM events WHERE contest_id = ? ORDER BY id DESC LIMIT ?').all(contestId, limit);
}
