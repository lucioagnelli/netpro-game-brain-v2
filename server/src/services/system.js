import os from 'node:os';
import { execFile } from 'node:child_process';
import { logEvent } from '../db.js';
import { AppError } from '../errors.js';

/** Esegue un comando di sistema (sostituibile nei test). */
export function runCommand(cmd, args) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, { timeout: 15_000 }, (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim())));
  });
}

export const ACTIONS = {
  kiosk: { label: 'Riavvio del touchscreen (gioco)', cmd: ['sudo', ['-n', 'systemctl', 'restart', 'npgb-kiosk']] },
  app: { label: 'Riavvio del gestionale', cmd: ['sudo', ['-n', 'systemctl', 'restart', 'npgb']], delayed: true },
  reboot: { label: 'Riavvio del Raspberry', cmd: ['sudo', ['-n', 'systemctl', 'reboot']], delayed: true },
};

/**
 * Stato per la pagina Sistema. Le azioni sono disponibili solo se il gestionale gira come servizio
 * systemd (sul Raspberry), non in sviluppo.
 */
export async function systemInfo(db, { run = runCommand, app = {}, machine = null } = {}) {
  const managed = !!(process.env.INVOCATION_ID || process.env.NPGB_SYSTEM_ACTIONS);
  let kiosk = 'sconosciuto';
  if (managed) kiosk = await run('systemctl', ['is-active', 'npgb-kiosk']).catch((e) => e.message.split('\n')[0] || 'inactive');
  const last = db.prepare('SELECT MAX(played_at) AS at FROM plays').get().at;
  return {
    managed,
    hostname: os.hostname(),
    uptime_s: Math.round(os.uptime()),
    app_uptime_s: Math.round(process.uptime()),
    app,
    kiosk,
    last_play_at: last,
    machine_busy: !!(machine && (machine.busy || machine.pending > 0)),
  };
}

/**
 * Esegue un riavvio. Rifiuta se è in corso un'erogazione (si perderebbe l'esito della consegna).
 * Gestionale e Raspberry si riavviano dopo aver risposto alla richiesta.
 */
export async function systemAction(db, action, { run = runCommand, machine = null, actor, now, later = (fn) => setTimeout(fn, 800) }) {
  const a = ACTIONS[action];
  if (!a) throw new AppError('Azione non valida');
  if (!process.env.INVOCATION_ID && !process.env.NPGB_SYSTEM_ACTIONS) {
    throw new AppError('Il gestionale non è avviato come servizio: riavvio disponibile solo sul Raspberry', { status: 409, code: 'NOT_MANAGED' });
  }
  if (machine && (machine.busy || machine.pending > 0)) {
    throw new AppError('Erogazione di un premio in corso: attendi qualche secondo e riprova', { status: 409, code: 'BUSY' });
  }
  logEvent(db, { type: `system.${action}`, actor, level: 'warn', message: `${a.label} richiesto` }, now);
  const [cmd, args] = a.cmd;
  if (a.delayed) {
    later(() => run(cmd, args).catch((e) => console.error(`${a.label} non riuscito:`, e.message)));
    return { ok: true, delayed: true };
  }
  await run(cmd, args).catch((e) => {
    throw new AppError(`${a.label} non riuscito: ${e.message}`, { status: 500 });
  });
  return { ok: true, delayed: false };
}
