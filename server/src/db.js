import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';

const MIGRATIONS_DIR = path.join(import.meta.dirname, 'migrations');

/** Apre (o crea) il database SQLite e applica le migrazioni mancanti. */
export function openDb(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA synchronous = NORMAL;');
  migrate(db);
  return db;
}

export function migrate(db) {
  db.exec('CREATE TABLE IF NOT EXISTS schema_migrations (name TEXT PRIMARY KEY, applied_at TEXT NOT NULL)');
  const done = new Set(db.prepare('SELECT name FROM schema_migrations').all().map((r) => r.name));
  const files = fs.readdirSync(MIGRATIONS_DIR).filter((f) => f.endsWith('.sql')).sort();
  for (const f of files) {
    if (done.has(f)) continue;
    tx(db, () => {
      db.exec(fs.readFileSync(path.join(MIGRATIONS_DIR, f), 'utf8'));
      db.prepare("INSERT INTO schema_migrations (name, applied_at) VALUES (?, datetime('now', 'localtime'))").run(f);
    });
  }
}

let depth = 0;
/**
 * Esegue fn in una transazione. BEGIN IMMEDIATE prende subito il lock in scrittura,
 * quindi due giocate non possono mai leggere lo stesso momento vincente libero.
 * Le chiamate annidate riusano la transazione esterna.
 */
export function tx(db, fn) {
  if (depth > 0) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (err) {
    db.exec('ROLLBACK');
    throw err;
  } finally {
    depth--;
  }
}

export function logEvent(db, { type, message, actor = null, contestId = null, level = 'info', data = null }, now) {
  db.prepare(
    'INSERT INTO events (at, level, type, actor, contest_id, message, data) VALUES (?, ?, ?, ?, ?, ?, ?)',
  ).run(now, level, type, actor, contestId, message, data == null ? null : JSON.stringify(data));
}

/** Tiene solo i parametri nominati presenti nella query (node:sqlite rifiuta quelli in più). */
export function pick(sql, params) {
  const out = {};
  for (const [k, v] of Object.entries(params)) if (new RegExp(`[:@$]${k}\\b`).test(sql)) out[k] = v;
  return out;
}
