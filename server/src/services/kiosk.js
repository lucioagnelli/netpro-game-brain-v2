import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { activeContest, getContest } from './contests.js';
import { getTestMode } from './service.js';

/** Formati accettati per la copertina del touchscreen. */
export const COVER_TYPES = {
  'video/mp4': { ext: 'mp4', kind: 'video' },
  'video/webm': { ext: 'webm', kind: 'video' },
  'image/jpeg': { ext: 'jpg', kind: 'image' },
  'image/png': { ext: 'png', kind: 'image' },
  'image/webp': { ext: 'webp', kind: 'image' },
};
export const MAX_COVER_BYTES = 500 * 1024 * 1024;
const FREE_MARGIN = 200 * 1024 * 1024;

/** Analizza il file con ffprobe (se presente): risoluzione, codec, durata e avvisi per lo schermo 1080×1920. */
export function probeMedia(file, kind) {
  return new Promise((resolve) => {
    execFile('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_streams', '-show_format', file], { timeout: 30_000 }, (err, stdout) => {
      if (err) return resolve(err.code === 'ENOENT' ? { probed: false, warnings: [] } : { probed: true, error: true, warnings: [] });
      let data;
      try {
        data = JSON.parse(stdout);
      } catch {
        return resolve({ probed: true, error: true, warnings: [] });
      }
      const v = data.streams?.find((s) => s.codec_type === 'video');
      if (!v) return resolve({ probed: true, error: true, warnings: [] });
      const rotation = Math.abs(Number(v.side_data_list?.find((d) => d.rotation != null)?.rotation ?? v.tags?.rotate ?? 0)) % 180;
      const width = rotation === 90 ? v.height : v.width;
      const height = rotation === 90 ? v.width : v.height;
      const info = {
        probed: true,
        width,
        height,
        codec: v.codec_name,
        duration: kind === 'video' ? Number(data.format?.duration) || null : null,
        audio: kind === 'video' && data.streams.some((s) => s.codec_type === 'audio'),
        warnings: [],
      };
      if (width > height) info.warnings.push(`L'immagine è orizzontale (${width}×${height}): lo schermo è verticale 1080×1920, ai lati resteranno bande nere.`);
      else if (Math.abs(width / height - 1080 / 1920) > 0.02) info.warnings.push(`Proporzioni ${width}×${height} diverse da 1080×1920: resteranno bande nere.`);
      if (kind === 'video') {
        if (v.codec_name !== 'h264') info.warnings.push(`Codec video ${v.codec_name}: il Raspberry decodifica in hardware solo H.264, il video potrebbe scattare. Esportarlo in MP4 H.264.`);
        if (width * height > 1080 * 1920) info.warnings.push(`Risoluzione ${width}×${height} superiore a 1080×1920: il Raspberry potrebbe non riprodurlo fluidamente.`);
        if (info.audio) info.warnings.push("Il video contiene l'audio: sul touchscreen viene riprodotto senza suono.");
      }
      resolve(info);
    });
  });
}

/** Riceve il file caricato (stream della richiesta) e lo imposta come copertina del concorso. */
export async function saveCover(db, mediaDir, contestId, req, actor, now) {
  const contest = getContest(db, contestId, now);
  const type = COVER_TYPES[String(req.get('content-type') ?? '').split(';')[0].trim().toLowerCase()];
  if (!type) throw new AppError('Formato non supportato: caricare un video MP4 (H.264) o WebM, oppure un\'immagine JPG, PNG o WebP', { status: 415, code: 'MEDIA_TYPE' });
  const declared = Number(req.get('content-length'));
  if (declared > MAX_COVER_BYTES) throw new AppError(`File troppo grande: massimo ${MAX_COVER_BYTES / 1024 / 1024} MB`, { status: 413, code: 'TOO_LARGE' });
  fs.mkdirSync(mediaDir, { recursive: true });
  const free = fs.statfsSync(mediaDir);
  if (declared && free.bavail * free.bsize < declared + FREE_MARGIN) throw new AppError('Spazio su disco insufficiente sul Raspberry', { status: 507, code: 'NO_SPACE' });

  let name = '';
  try {
    name = decodeURIComponent(String(req.get('x-file-name') ?? ''));
  } catch {
    /* nome non decodificabile: si usa quello generico */
  }
  name = name.replace(/[\\/\x00-\x1f]/g, '').slice(0, 200) || `copertina.${type.ext}`;
  const file = `c${contest.id}-${Date.now().toString(36)}-${crypto.randomBytes(6).toString('hex')}.${type.ext}`;
  // File temporaneo nascosto (punto iniziale): non viene servito finché non è completo.
  const tmp = path.join(mediaDir, `.upload-${file}`);
  let size = 0;
  let info;
  const limit = new Transform({
    transform(chunk, enc, cb) {
      size += chunk.length;
      if (size > MAX_COVER_BYTES) return cb(new AppError(`File troppo grande: massimo ${MAX_COVER_BYTES / 1024 / 1024} MB`, { status: 413, code: 'TOO_LARGE' }));
      cb(null, chunk);
    },
  });
  try {
    await pipeline(req, limit, fs.createWriteStream(tmp));
    if (!size) throw new AppError('Il file è vuoto');
    info = await probeMedia(tmp, type.kind);
    if (info.error) throw new AppError(type.kind === 'video' ? 'Il file non è un video leggibile' : "Il file non è un'immagine leggibile", { code: 'MEDIA_INVALID' });
    fs.renameSync(tmp, path.join(mediaDir, file));
  } catch (e) {
    fs.rmSync(tmp, { force: true });
    if (e instanceof AppError) throw e;
    throw new AppError(`Caricamento non riuscito: ${e.message}`, { code: 'UPLOAD' });
  }
  const old = contest.cover_file;
  db.prepare('UPDATE contests SET cover_file = ?, cover_type = ?, cover_name = ?, cover_size = ?, cover_info = ?, cover_at = ? WHERE id = ?').run(
    file,
    type.kind,
    name,
    size,
    JSON.stringify(info),
    now,
    contest.id,
  );
  if (old) fs.rmSync(path.join(mediaDir, path.basename(old)), { force: true });
  logEvent(db, { type: 'kiosk.cover', actor, contestId: contest.id, message: `Copertina del touchscreen: ${name} (${(size / 1024 / 1024).toFixed(1)} MB)` }, now);
  return getKioskSettings(db, contest.id, now);
}

export function removeCover(db, mediaDir, contestId, actor, now) {
  const contest = getContest(db, contestId, now);
  if (!contest.cover_file) return getKioskSettings(db, contest.id, now);
  db.prepare('UPDATE contests SET cover_file = NULL, cover_type = NULL, cover_name = NULL, cover_size = NULL, cover_info = NULL, cover_at = ? WHERE id = ?').run(now, contest.id);
  fs.rmSync(path.join(mediaDir, path.basename(contest.cover_file)), { force: true });
  logEvent(db, { type: 'kiosk.cover', actor, contestId: contest.id, message: 'Copertina del touchscreen rimossa' }, now);
  return getKioskSettings(db, contest.id, now);
}

export function updateKioskSettings(db, contestId, input, actor, now) {
  const contest = getContest(db, contestId, now);
  if (input.invite !== undefined) {
    db.prepare('UPDATE contests SET kiosk_invite = ? WHERE id = ?').run(input.invite ? 1 : 0, contest.id);
    logEvent(db, { type: 'kiosk.settings', actor, contestId: contest.id, message: `Scritta "Tocca lo schermo per giocare": ${input.invite ? 'visibile' : 'nascosta'}` }, now);
  }
  return getKioskSettings(db, contest.id, now);
}

const coverOf = (c) => (c.cover_file ? { url: `/media/${c.cover_file}`, type: c.cover_type } : null);

export function getKioskSettings(db, contestId, now) {
  const c = getContest(db, contestId, now);
  return {
    contest_id: c.id,
    invite: !!c.kiosk_invite,
    cover: c.cover_file
      ? { ...coverOf(c), name: c.cover_name, size: c.cover_size, uploaded_at: c.cover_at, info: c.cover_info ? JSON.parse(c.cover_info) : null }
      : null,
  };
}

const NOT_READY = {
  NO_CONTEST: 'Nessun concorso in corso oggi',
  NO_PLAN: 'Il piano vincite del concorso in corso non è stato generato',
  CLOCK: "L'orologio del Raspberry non è sincronizzato (manca la connessione a internet)",
  MACHINE_OFF: 'La comunicazione con la macchina è disattivata',
  MACHINE_OFFLINE: 'La macchina non è collegata',
};

/**
 * Stato per il touchscreen: concorso in corso, copertina e se si può giocare.
 * machine: stato del MachineController (null se non disponibile); clockOk: orologio sincronizzato.
 */
export function kioskState(db, now, { machine, clockOk }) {
  // Modalità prova: il touchscreen gioca sul concorso in prova anche fuori dalle date e senza piano.
  const tm = getTestMode(db, now);
  const c = tm.active ? getContest(db, tm.contest_id, now) : activeContest(db, now);
  let reason = null;
  if (!clockOk) reason = 'CLOCK';
  else if (!c) reason = 'NO_CONTEST';
  else if (!tm.active && !c.plan_generated_at) reason = 'NO_PLAN';
  else if (!machine || machine.driver === 'none') reason = 'MACHINE_OFF';
  else if (machine.status !== 'connected') reason = 'MACHINE_OFFLINE';
  return {
    now,
    ready: !reason,
    reason,
    message: reason ? NOT_READY[reason] : null,
    contest: c ? { id: c.id, name: c.name, venue: c.venue, prize_mode: c.prize_mode, cover: coverOf(c), invite: !!c.kiosk_invite } : null,
    test: tm.active ? { until: tm.until } : null,
  };
}

/**
 * Blocco dopo troppi codici non validi di seguito (una sola macchina, quindi un solo contatore):
 * rende inutile provare codici a caso dal touchscreen.
 */
export function createKioskGuard({ maxFails = 5, lockMs = 60_000, clock = Date.now } = {}) {
  let fails = 0;
  let lockedUntil = 0;
  return {
    lockedSeconds() {
      const left = lockedUntil - clock();
      return left > 0 ? Math.ceil(left / 1000) : 0;
    },
    fail() {
      fails++;
      if (fails >= maxFails) {
        fails = 0;
        lockedUntil = clock() + lockMs;
        return { locked: true, seconds: Math.ceil(lockMs / 1000) };
      }
      return { locked: false, left: maxFails - fails };
    },
    reset() {
      fails = 0;
    },
  };
}

/** Sincronizzazione dell'orologio (NTP), controllata ogni 30 secondi con timedatectl. */
export function startClockWatch() {
  let ok = true;
  const check = () =>
    execFile('timedatectl', ['show', '-p', 'NTPSynchronized', '--value'], { timeout: 5000 }, (err, out) => {
      ok = err ? true : String(out).trim() === 'yes'; // senza timedatectl (sviluppo) non si blocca il gioco
    });
  check();
  setInterval(check, 30_000).unref();
  return () => ok;
}
