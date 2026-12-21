import bcrypt from 'bcryptjs';
import crypto from 'node:crypto';
import { AppError } from './errors.js';
import { logEvent } from './db.js';

export async function createUser(db, username, password, now, role = null) {
  const u = String(username ?? '').trim();
  if (!/^[\w.@-]{3,40}$/.test(u)) throw new AppError('Nome utente: 3-40 caratteri (lettere, numeri, . _ - @)');
  if (String(password ?? '').length < 8) throw new AppError('La password deve avere almeno 8 caratteri');
  const hash = await bcrypt.hash(password, 12);
  const existing = db.prepare('SELECT id FROM users WHERE username = ?').get(u);
  if (role && !['admin', 'operator'].includes(role)) throw new AppError('Ruolo non valido');
  if (existing) {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, existing.id);
    if (role) db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, existing.id);
  } else db.prepare('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)').run(u, hash, role ?? 'admin', now);
  return { username: u, created: !existing, role: db.prepare('SELECT role FROM users WHERE username = ?').get(u).role };
}

// Hash fittizio: il confronto richiede lo stesso tempo anche se l'utente non esiste.
const DUMMY_HASH = bcrypt.hashSync(crypto.randomBytes(16).toString('hex'), 12);
const failures = new Map();

export async function login(db, username, password, ip, now) {
  const key = `${ip}`;
  const f = failures.get(key);
  if (f && f.count >= 5 && Date.now() - f.last < 60_000) {
    throw new AppError('Troppi tentativi: riprova tra un minuto', { status: 429, code: 'RATE_LIMIT' });
  }
  const user = db.prepare('SELECT * FROM users WHERE username = ?').get(String(username ?? '').trim());
  const ok = await bcrypt.compare(String(password ?? ''), user?.password_hash ?? DUMMY_HASH);
  if (!user || !ok) {
    failures.set(key, { count: (f && Date.now() - f.last < 60_000 ? f.count : 0) + 1, last: Date.now() });
    logEvent(db, { type: 'auth.failed', level: 'warn', message: `Accesso fallito per "${String(username ?? '').slice(0, 40)}" da ${ip}` }, now);
    throw new AppError('Nome utente o password errati', { status: 401, code: 'BAD_CREDENTIALS' });
  }
  failures.delete(key);
  logEvent(db, { type: 'auth.login', actor: user.username, message: `Accesso da ${ip}` }, now);
  return { id: user.id, username: user.username, role: user.role };
}

export async function changePassword(db, userId, current, next) {
  const user = db.prepare('SELECT * FROM users WHERE id = ?').get(userId);
  if (!user || !(await bcrypt.compare(String(current ?? ''), user.password_hash))) throw new AppError('Password attuale errata');
  if (String(next ?? '').length < 8) throw new AppError('La nuova password deve avere almeno 8 caratteri');
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await bcrypt.hash(next, 12), user.id);
}

/** Solo amministratori: il ruolo si legge dal database, così un cambio di ruolo vale subito. */
export function requireAdmin(db) {
  return (req, res, next) => {
    const role = req.session?.user ? db.prepare('SELECT role FROM users WHERE id = ?').get(req.session.user.id)?.role : null;
    if (role === 'admin') return next();
    res.status(403).json({ error: 'Operazione riservata agli amministratori', code: 'ADMIN_ONLY' });
  };
}

export function requireUser(req, res, next) {
  if (req.session?.user) return next();
  res.status(401).json({ error: 'Accesso richiesto', code: 'AUTH' });
}

/** Chiave del dispositivo (touchscreen/servizio macchina) per le API di gioco, confrontata a tempo costante. */
export function deviceKeyOk(req, key) {
  const given = String(req.get('x-api-key') ?? '');
  if (!key || !given) return false;
  const a = Buffer.from(given);
  const b = Buffer.from(key);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
