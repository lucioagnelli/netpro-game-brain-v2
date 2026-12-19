// Operazioni straordinarie con codice di controllo: ripianifica, azzera, elimina.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';
import { getMachine } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play } from '../src/services/plays.js';
import { _resetChallenges } from '../src/services/danger.js';
import { slotStock } from '../src/services/slotstock.js';

let clock = '2027-01-01 08:00:00';
let db, server, base, dir;
let cookie = '';

before(async () => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npgb-danger-'));
  db = openDb(path.join(dir, 'npgb.sqlite'));
  await createUser(db, 'admin', 'password123', clock);
  getMachine(db);
  const app = createApp({ db, sessionSecret: 's'.repeat(40), playApiKey: 'k'.repeat(40), now: () => clock, dbFile: path.join(dir, 'npgb.sqlite') });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
});
after(() => {
  server.close();
  fs.rmSync(dir, { recursive: true, force: true });
});

async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body == null ? undefined : JSON.stringify(body) });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  return { status: res.status, body: await res.json() };
}

/** Concorso iniziato il 4 del mese m, con 3 giorni di gioco già fatti e alcune vincite consegnate. */
let month = 0;
function startedContest(name) {
  const m = `2027-0${++month}`;
  clock = `${m}-01 08:00:00`;
  const c = createContest(db, { name, venue: 'Centro', start_date: `${m}-04`, end_date: `${m}-10`, total_prizes: 20 }, 'test', clock);
  generatePlan(db, c.id, 'test', clock);
  generateBatch(db, c.id, { quantity: 200 }, 'test', clock);
  const codes = db.prepare("SELECT code FROM codes WHERE contest_id = ? AND status = 'available'").all(c.id).map((r) => r.code);
  let i = 0;
  for (const day of [`${m}-04`, `${m}-05`, `${m}-06`]) {
    for (const h of ['12', '15', '18', '20']) {
      clock = `${day} ${h}:59:00`;
      play(db, { code: codes[i++], source: 'test' }, clock);
    }
  }
  db.prepare("UPDATE plays SET delivery = 'delivered', delivered_at = ? WHERE contest_id = ? AND delivery = 'pending'").run(clock, c.id);
  clock = `${m}-07 09:00:00`;
  return c;
}
const count = (sql, ...a) => db.prepare(sql).get(...a).n;

test('codice di controllo: errato, monouso, 3 tentativi, situazione cambiata', async () => {
  _resetChallenges();
  const c = startedContest('Codici');
  // Senza richiesta: rifiutato.
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: 'AAAAAA' })).body.code, 'CHALLENGE_EXPIRED');
  let ch = (await call('POST', `/api/contests/${c.id}/danger/delete/challenge`, {})).body;
  assert.match(ch.code, /^[A-Z0-9]{6}$/);
  assert.equal(ch.impact.plays, 12);
  // Errato due volte, poi il terzo errore annulla la richiesta.
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: 'XXXXXX' })).body.code, 'CHALLENGE_WRONG');
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: 'XXXXXX' })).body.code, 'CHALLENGE_WRONG');
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: 'XXXXXX' })).body.code, 'CHALLENGE_EXPIRED');
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: ch.code })).body.code, 'CHALLENGE_EXPIRED');
  // Una nuova giocata tra richiesta e conferma: serve un nuovo codice.
  ch = (await call('POST', `/api/contests/${c.id}/danger/delete/challenge`, {})).body;
  const free = db.prepare("SELECT code FROM codes WHERE contest_id = ? AND status = 'available' LIMIT 1").get(c.id).code;
  play(db, { code: free, source: 'test' }, clock);
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: ch.code })).body.code, 'CHANGED');
  assert.equal(count('SELECT COUNT(*) n FROM contests WHERE id = ?', c.id), 1);
  // Il codice di un'operazione non vale per un'altra.
  ch = (await call('POST', `/api/contests/${c.id}/danger/reset/challenge`, {})).body;
  assert.equal((await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: ch.code })).body.code, 'CHALLENGE_EXPIRED');
});

test('ripianifica: le vincite restano, i premi rimasti vanno da adesso alla fine', async () => {
  _resetChallenges();
  const c = startedContest('Ripianifica');
  const won = count('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL', c.id);
  const plays = count('SELECT COUNT(*) n FROM plays WHERE contest_id = ?', c.id);
  assert.ok(won > 0 && won < 20);
  const ch = (await call('POST', `/api/contests/${c.id}/danger/replan/challenge`, {})).body;
  const r = await call('POST', `/api/contests/${c.id}/danger/replan/confirm`, { code: ch.code.toLowerCase().replace(/(...)/, '$1 ') });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.match(r.body.backup, /^npgb-.*prima-replan/);
  assert.ok(fs.existsSync(path.join(dir, 'backups', r.body.backup)));
  assert.equal(count('SELECT COUNT(*) n FROM plays WHERE contest_id = ?', c.id), plays);
  assert.equal(count('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL', c.id), won);
  assert.equal(count('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ?', c.id), 20);
  assert.equal(count('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ? AND play_id IS NULL AND win_at <= ?', c.id, clock), 0);
  const ev = db.prepare("SELECT * FROM events WHERE type = 'contest.replanned' ORDER BY id DESC").get();
  assert.match(ev.message, /codice di controllo/);
});

test('azzera: giocate e piano eliminati, codici di nuovo validi, numeri di giocata non riusati', async () => {
  _resetChallenges();
  const c = startedContest('Demo');
  const maxId = count('SELECT MAX(id) n FROM plays');
  db.prepare("INSERT INTO stock_loads (contest_id, at, kind, quantity) VALUES (?, ?, 'load', 48)").run(c.id, clock);
  const ch = (await call('POST', `/api/contests/${c.id}/danger/reset/challenge`, { free_codes: true })).body;
  assert.equal(ch.options.clear_loads, true);
  assert.equal(ch.impact.loads, 1);
  assert.equal(ch.options.free_codes, true);
  const r = await call('POST', `/api/contests/${c.id}/danger/reset/confirm`, { code: ch.code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(count('SELECT COUNT(*) n FROM plays WHERE contest_id = ?', c.id), 0);
  assert.equal(count('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ?', c.id), 0);
  assert.equal(count("SELECT COUNT(*) n FROM codes WHERE contest_id = ? AND status = 'used'", c.id), 0);
  assert.equal(db.prepare('SELECT plan_generated_at FROM contests WHERE id = ?').get(c.id).plan_generated_at, null);
  // Carichi eliminati: le scorte delle piste vanno registrate di nuovo.
  assert.equal(count('SELECT COUNT(*) n FROM stock_loads WHERE contest_id = ?', c.id), 0);
  assert.equal(slotStock(db, c.id).tracked, false);
  // Il concorso si può modificare e rigiocare: la nuova giocata non riusa i numeri eliminati.
  clock = clock.replace('09:00:00', '09:00:01');
  generatePlan(db, c.id, 'test', clock);
  clock = clock.replace('09:00:01', '12:00:00');
  const p = play(db, { code: db.prepare("SELECT code FROM codes WHERE contest_id = ? LIMIT 1").get(c.id).code, source: 'test' }, clock);
  assert.ok(p.playId > maxId, `${p.playId} > ${maxId}`);
  // L'evento inviato al monitoraggio porta il codice del concorso.
  assert.equal(db.prepare("SELECT json_extract(data, '$.code') AS code FROM events WHERE type = 'contest.reset'").get().code, c.code);
});

test('elimina: concorso con giocate eliminato, backup creato', async () => {
  _resetChallenges();
  const c = startedContest('Da eliminare');
  const ch = (await call('POST', `/api/contests/${c.id}/danger/delete/challenge`, {})).body;
  const r = await call('POST', `/api/contests/${c.id}/danger/delete/confirm`, { code: ch.code });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(count('SELECT COUNT(*) n FROM contests WHERE id = ?', c.id), 0);
  assert.equal(count('SELECT COUNT(*) n FROM plays WHERE contest_id = ?', c.id), 0);
  assert.equal(count('SELECT COUNT(*) n FROM codes WHERE contest_id = ?', c.id), 0);
  // La copia di sicurezza contiene ancora il concorso.
  const copy = openDb(path.join(dir, 'backups', r.body.backup));
  assert.equal(copy.prepare('SELECT COUNT(*) n FROM contests WHERE id = ?').get(c.id).n, 1);
  copy.close();
  // Il vecchio DELETE senza codice non esiste più.
  assert.equal((await call('DELETE', `/api/contests/${c.id}`)).status, 404);
});
