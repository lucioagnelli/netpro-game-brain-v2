// Tutte le date sono stringhe in ora locale del Raspberry (Europe/Rome):
// giorno 'YYYY-MM-DD', istante 'YYYY-MM-DD HH:MM:SS'. Le stringhe si confrontano e ordinano come testo.

const pad = (n) => String(n).padStart(2, '0');

export function fmtLocal(d = new Date()) {
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

export const nowLocal = () => fmtLocal(new Date());
export const dayOf = (dateTime) => dateTime.slice(0, 10);

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIME_RE = /^([01]\d|2[0-3]):([0-5]\d)(?::([0-5]\d))?$/;

export function isDate(s) {
  if (typeof s !== 'string' || !DATE_RE.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
}

export const isTime = (s) => typeof s === 'string' && TIME_RE.test(s);

/** 'HH:MM' o 'HH:MM:SS' -> secondi dalla mezzanotte. */
export function timeToSec(s) {
  const m = TIME_RE.exec(s);
  if (!m) throw new Error(`Orario non valido: ${s}`);
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3] ?? 0);
}

export function secToTime(sec) {
  return `${pad(Math.floor(sec / 3600))}:${pad(Math.floor((sec % 3600) / 60))}:${pad(sec % 60)}`;
}

export const hhmm = (s) => (s ? s.slice(0, 5) : s);

export function addDays(date, n) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Giorno della settimana ISO: 1 = lunedì ... 7 = domenica. */
export function isoWeekday(date) {
  const w = new Date(`${date}T00:00:00Z`).getUTCDay();
  return w === 0 ? 7 : w;
}

export function dateRange(from, to) {
  const out = [];
  for (let d = from; d <= to; d = addDays(d, 1)) out.push(d);
  return out;
}

export const WEEKDAYS = ['', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
