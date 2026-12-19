import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';

let server;
let base;
let db;
let cookie = '';
let clock = '2027-01-01 08:00:00';
const KEY = 'k'.repeat(40);

before(async () => {
  db = openDb(':memory:');
  await createUser(db, 'admin', 'password123', clock);
  const app = createApp({ db, sessionSecret: 's'.repeat(40), playApiKey: KEY, now: () => clock });
  server = app.listen(0);
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}/api`;
});
after(() => server.close());

async function call(method, path, body, headers = {}) {
  const res = await fetch(base + path, {
    method,
    headers: { 'content-type': 'application/json', cookie, ...headers },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, body: type.includes('json') ? await res.json() : await res.arrayBuffer() };
}

test('flusso completo via API', async () => {
  assert.equal((await call('GET', '/contests')).status, 401);
  assert.equal((await call('POST', '/auth/login', { username: 'admin', password: 'sbagliata' })).status, 401);
  assert.equal((await call('POST', '/auth/login', { username: 'admin', password: 'password123' })).status, 200);

  const c = (await call('POST', '/contests', { name: 'Gennaio', venue: 'Centro Nord', start_date: '2027-01-04', end_date: '2027-01-05', total_prizes: 4 })).body;
  assert.ok(c.id);
  const bad = await call('POST', '/contests', { name: 'X', venue: 'Y', start_date: '2027-01-05', end_date: '2027-01-06', total_prizes: 1 });
  assert.equal(bad.status, 400);
  assert.match(bad.body.error, /contemporanei/);

  const plan = (await call('POST', `/contests/${c.id}/plan/generate`)).body;
  assert.equal(plan.summary.moments, 4);
  assert.equal((await call('GET', `/contests/${c.id}/moments?pageSize=10`)).body.total, 4);

  const batch = await call('POST', `/contests/${c.id}/codes`, { quantity: 20, label: 'App partner' });
  assert.equal(batch.status, 201);
  const xlsx = await call('GET', `/contests/${c.id}/codes.xlsx?batch=${batch.body.id}`);
  assert.equal(xlsx.status, 200);
  assert.equal(Buffer.from(xlsx.body).subarray(0, 2).toString(), 'PK'); // zip = xlsx
  const codes = (await call('GET', `/contests/${c.id}/codes`)).body;
  assert.equal(codes.summary.available, 20);
  assert.ok(codes.batches[0].exported_at);

  // Giocata dal dispositivo con chiave X-Api-Key, senza sessione operatore.
  const saved = cookie;
  cookie = '';
  clock = '2027-01-05 20:59:30'; // tutti e 4 i momenti sono già scaduti
  const [k1, k2] = db.prepare('SELECT code FROM codes ORDER BY id LIMIT 2').all().map((r) => r.code);
  assert.equal((await call('POST', '/play', { code: k1 })).status, 401);
  assert.equal((await call('POST', '/play', { code: k1 }, { 'x-api-key': 'x'.repeat(40) })).status, 401);
  const win = await call('POST', '/play', { code: k1 }, { 'x-api-key': KEY });
  assert.equal(win.body.result, 'win');
  assert.equal((await call('POST', '/play', { code: k1 }, { 'x-api-key': KEY })).body.reason, 'CODE_USED');
  const del = await call('POST', `/plays/${win.body.playId}/delivery`, { status: 'delivered', slot: '23' }, { 'x-api-key': KEY });
  assert.equal(del.body.delivery, 'delivered');
  assert.equal((await call('GET', `/contests/${c.id}/stats`)).status, 401);

  cookie = saved;
  assert.equal((await call('POST', '/play', { code: k2 })).body.result, 'win'); // giocata manuale operatore
  const plays = (await call('GET', `/contests/${c.id}/plays?result=win`)).body;
  assert.equal(plays.total, 2);
  assert.equal(plays.rows.find((r) => r.source === 'operatore').code, k2);
  const stats = (await call('GET', `/contests/${c.id}/stats`)).body;
  assert.equal(stats.totals.wins, 2);
  assert.equal(stats.totals.rejected, 1);
  assert.equal(stats.codes.used, 2);
  assert.equal((await call('POST', `/contests/${c.id}/plan/reset`)).status, 400);
  assert.equal((await call('DELETE', `/contests/${c.id}`)).status, 404); // solo con codice di controllo
  for (const f of ['plays.xlsx', 'plan.xlsx', 'codes.xlsx']) assert.equal((await call('GET', `/contests/${c.id}/${f}`)).status, 200);
  const dash = (await call('GET', '/dashboard')).body;
  assert.equal(dash.active, true);
  assert.equal(dash.recent.length, 3);
});

test('aggiornamenti in tempo reale (SSE)', async () => {
  const ctrl = new AbortController();
  const res = await fetch(`${base}/live`, { headers: { cookie }, signal: ctrl.signal });
  assert.equal(res.headers.get('content-type'), 'text/event-stream');
  const reader = res.body.getReader();
  await reader.read(); // retry
  await call('PUT', '/machine', { ...(await call('GET', '/machine')).body, name: 'Adimac test' });
  let text = '';
  while (!text.includes('machine')) text += new TextDecoder().decode((await reader.read()).value);
  assert.match(text, /"type":"machine"/);
  ctrl.abort();
});

test('riepilogo PDF del concorso', async () => {
  const contests = (await call('GET', '/contests')).body;
  const res = await call('GET', `/contests/${contests[0].id}/report.pdf`);
  assert.equal(res.status, 200);
  const buf = Buffer.from(res.body);
  assert.equal(buf.subarray(0, 5).toString(), '%PDF-');
  assert.ok(buf.length > 2000);
  assert.equal((await call('GET', '/contests/9999/report.pdf')).status, 404);
});
