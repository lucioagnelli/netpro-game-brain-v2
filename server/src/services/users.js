import bcrypt from 'bcryptjs';
import { logEvent } from '../db.js';
import { AppError, notFound } from '../errors.js';

export const ROLES = { admin: 'Amministratore', operator: 'Operatore' };

export function listUsers(db) {
  return db.prepare('SELECT id, username, role, created_at FROM users ORDER BY username').all();
}

export function getRole(db, userId) {
  return db.prepare('SELECT role FROM users WHERE id = ?').get(userId)?.role ?? null;
}

const checkName = (u) => {
  if (!/^[\w.@-]{3,40}$/.test(u)) throw new AppError('Nome utente: 3-40 caratteri (lettere, numeri, . _ - @)');
};
const checkPassword = (p) => {
  if (String(p ?? '').length < 8) throw new AppError('La password deve avere almeno 8 caratteri');
};
const checkRole = (r) => {
  if (!ROLES[r]) throw new AppError('Ruolo non valido');
};
const admins = (db) => db.prepare("SELECT COUNT(*) AS n FROM users WHERE role = 'admin'").get().n;

export async function addUser(db, input, actor, now) {
  const username = String(input.username ?? '').trim();
  checkName(username);
  checkPassword(input.password);
  const role = input.role ?? 'operator';
  checkRole(role);
  if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) throw new AppError(`L'utente "${username}" esiste già`);
  const hash = await bcrypt.hash(String(input.password), 12);
  const id = Number(db.prepare('INSERT INTO users (username, password_hash, role, created_at) VALUES (?, ?, ?, ?)').run(username, hash, role, now).lastInsertRowid);
  logEvent(db, { type: 'user.create', actor, message: `Creato l'utente "${username}" (${ROLES[role].toLowerCase()})` }, now);
  return { id, username, role };
}

export async function updateUser(db, id, input, actor, now) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!u) throw notFound('Utente');
  if (input.role !== undefined && input.role !== u.role) {
    checkRole(input.role);
    if (u.role === 'admin' && admins(db) <= 1) throw new AppError('Deve restare almeno un amministratore');
    db.prepare('UPDATE users SET role = ? WHERE id = ?').run(input.role, u.id);
    logEvent(db, { type: 'user.role', actor, message: `Utente "${u.username}": ruolo ${ROLES[input.role].toLowerCase()}` }, now);
  }
  if (input.password) {
    checkPassword(input.password);
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(await bcrypt.hash(String(input.password), 12), u.id);
    logEvent(db, { type: 'user.password', actor, message: `Password dell'utente "${u.username}" reimpostata` }, now);
  }
  return db.prepare('SELECT id, username, role, created_at FROM users WHERE id = ?').get(u.id);
}

export function deleteUser(db, id, selfId, actor, now) {
  const u = db.prepare('SELECT * FROM users WHERE id = ?').get(Number(id));
  if (!u) throw notFound('Utente');
  if (u.id === selfId) throw new AppError('Non puoi eliminare il tuo utente');
  if (u.role === 'admin' && admins(db) <= 1) throw new AppError('Deve restare almeno un amministratore');
  db.prepare('DELETE FROM users WHERE id = ?').run(u.id);
  logEvent(db, { type: 'user.delete', actor, level: 'warn', message: `Eliminato l'utente "${u.username}"` }, now);
}
