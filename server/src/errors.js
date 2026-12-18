/** Errore mostrato all'utente così com'è (validazione, regole di business). */
export class AppError extends Error {
  constructor(message, { status = 400, code = 'INVALID', details } = {}) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export const notFound = (what = 'Elemento') => new AppError(`${what} non trovato`, { status: 404, code: 'NOT_FOUND' });

export function toInt(v, { min = -Infinity, max = Infinity, field = 'Valore' } = {}) {
  const n = typeof v === 'number' ? v : Number(String(v ?? '').trim());
  if (!Number.isInteger(n)) throw new AppError(`${field}: inserire un numero intero`);
  if (n < min || n > max) throw new AppError(`${field}: deve essere tra ${min} e ${max}`);
  return n;
}

export const str = (v, max = 200) => String(v ?? '').trim().slice(0, max);
