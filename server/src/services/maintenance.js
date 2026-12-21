import { logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { activeContest } from './contests.js';

/** Durate consentite (minuti); 0 = finché non viene disattivata. */
export const DURATIONS = [30, 60, 120, 240, 480, 0];

const addMinutes = (ts, m) => {
  const d = new Date(`${ts.replace(' ', 'T')}`);
  d.setMinutes(d.getMinutes() + m);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
};

/**
 * Modalità manutenzione: il touchscreen mostra le funzioni di manutenzione (test delle piste,
 * impostazione delle piste, giacenze, selezione manuale) e il gioco è sospeso. Si può attivare
 * anche con un concorso in corso: il concorso non viene toccato (nessuna giocata, scorte invariate).
 */
export function getMaintenance(db, now) {
  const m = db.prepare('SELECT * FROM maintenance WHERE id = 1').get();
  const active = !!(m?.started_at && (!m.until || m.until > now));
  return { active, since: active ? m.started_at : null, by: active ? m.started_by : null, until: active ? m.until : null };
}

export function startMaintenance(db, input, actor, now) {
  const minutes = Number(input?.minutes ?? 60);
  if (!DURATIONS.includes(minutes)) throw new AppError('Durata non valida');
  const until = minutes ? addMinutes(now, minutes) : null;
  const was = getMaintenance(db, now);
  db.prepare('UPDATE maintenance SET started_at = ?, started_by = ?, until = ? WHERE id = 1').run(was.active ? was.since : now, was.active ? was.by : actor, until);
  const c = activeContest(db, now);
  logEvent(
    db,
    {
      type: was.active ? 'maintenance.extend' : 'maintenance.start',
      actor,
      contestId: c?.id ?? null,
      level: 'warn',
      message: `${was.active ? 'Modalità manutenzione prolungata' : 'Modalità manutenzione attivata'} ${until ? `fino alle ${until.slice(11, 16)}${until.slice(0, 10) !== now.slice(0, 10) ? ` del ${until.slice(8, 10)}/${until.slice(5, 7)}` : ''}` : 'senza scadenza'}: gioco sospeso${c ? `, il concorso «${c.name}» non viene toccato` : ''}`,
    },
    now,
  );
  return getMaintenance(db, now);
}

export function stopMaintenance(db, actor, now, { from = 'gestionale' } = {}) {
  const was = getMaintenance(db, now);
  db.prepare('UPDATE maintenance SET started_at = NULL, started_by = NULL, until = NULL WHERE id = 1').run();
  if (was.active) {
    logEvent(
      db,
      { type: 'maintenance.stop', actor, message: `Modalità manutenzione terminata ${from === 'touchscreen' ? 'dal touchscreen' : 'dal gestionale'}: il gioco riprende` },
      now,
    );
  }
  return getMaintenance(db, now);
}

/** Errore per le giocate durante la manutenzione. */
export function assertNotInMaintenance(db, now) {
  if (getMaintenance(db, now).active) throw new AppError('La macchina è in manutenzione: il gioco è sospeso', { status: 409, code: 'MAINTENANCE' });
}
