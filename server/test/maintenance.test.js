// Modalità manutenzione: attivazione solo da amministratore, gioco sospeso, concorso non toccato,
// funzioni del touchscreen (piste, erogazione manuale, test delle piste) anche con un concorso in corso.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';
import { getMachine, updateComm } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { createKioskGuard } from '../src/services/kiosk.js';
import { simulatedAdimac } from '../src/machine/transports.js';
import { MachineController } from '../src/machine/controller.js';

const T0 = '2027-01-01 08:00:00';
const DURING = '2027-01-05 11:00:00'; // concorso in corso
let clock = T0;
let db, ctl, server, base, contest, code;

before(async () => {
  db = openDb(':memory:');
  await createUser(db, 'admin', 'password123', T0);
  await createUser(db, 'hostess', 'password123', T0, 'operator');
  getMachine(db);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', T0);
  contest = createContest(db, { name: 'Manut', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 5 }, 'test', T0);
  generatePlan(db, contest.id, 'test', T0);
  generateBatch(db, contest.id, { quantity: 5 }, 'test', T0);
  code = db.prepare('SELECT code FROM codes LIMIT 1').get().code;
  ctl = new MachineController({ db, now: () => clock, factories: { simAdimac: () => simulatedAdimac({ vendMs: 20 }) } });
  await ctl.start();
  const app = createApp({ db, sessionSecret: 's'.repeat(40), playApiKey: 'k'.repeat(40), now: () => clock, machine: ctl, clockOk: () => true, kioskGuard: createKioskGuard() });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await ctl.stop();
});

function client() {
  let cookie = '';
  return async (method, url, body) => {
    const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body == null ? undefined : JSON.stringify(body) });
    const set = res.headers.getSetCookie();
    if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
    return { status: res.status, body: await res.json().catch(() => null) };
  };
}
const kiosk = client(); // richieste locali senza login: come il Chromium del Raspberry

test('solo un amministratore attiva la manutenzione; anche con un concorso in corso il concorso non viene toccato', async () => {
  clock = DURING;
  const op = client();
  assert.equal((await op('POST', '/api/auth/login', { username: 'hostess', password: 'password123' })).body.user.role, 'operator');
  assert.equal((await op('GET', '/api/auth/me')).body.user.role, 'operator');
  const denied = await op('POST', '/api/maintenance', { minutes: 60 });
  assert.equal(denied.status, 403);
  assert.equal(denied.body.code, 'ADMIN_ONLY');
  assert.equal((await op('GET', '/api/users')).status, 403);

  // Prima della manutenzione il touchscreen è pronto e le funzioni di manutenzione sono chiuse.
  assert.equal((await kiosk('GET', '/api/kiosk/state')).body.ready, true);
  assert.equal((await kiosk('GET', '/api/kiosk/maintenance')).status, 409);

  const adm = client();
  await adm('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  const on = await adm('POST', '/api/maintenance', { minutes: 60 });
  assert.equal(on.status, 200);
  assert.equal(on.body.active, true);
  assert.equal(on.body.until, '2027-01-05 12:00:00');

  const st = (await kiosk('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, false);
  assert.equal(st.reason, 'MAINTENANCE');
  assert.equal(st.maintenance.by, 'admin');

  // Nessuna giocata: né dal touchscreen né dalle API di gioco. Il codice resta disponibile.
  assert.equal((await kiosk('POST', '/api/kiosk/play', { code })).status, 409);
  const dev = await fetch(`${base}/api/play`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-api-key': 'k'.repeat(40) }, body: JSON.stringify({ code }) });
  assert.equal(dev.status, 409);
  assert.equal((await dev.json()).code, 'MAINTENANCE');
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plays').get().n, 0);
  assert.equal(db.prepare('SELECT status FROM codes WHERE code = ?').get(code).status, 'available');
});

test('dal touchscreen in manutenzione: capienza di più piste, erogazione manuale, test delle piste con il concorso in corso', async () => {
  const m = (await kiosk('GET', '/api/kiosk/maintenance')).body;
  assert.equal(m.maintenance.active, true);
  const [a, b] = m.machine.slots;
  const upd = await kiosk('POST', '/api/kiosk/maintenance/slots', {
    slots: [
      { id: a.id, capacity: 7 },
      { id: b.id, capacity: 7, enabled: false, code: '99' },
    ],
  });
  assert.equal(upd.status, 200);
  const after = getMachine(db).slots;
  assert.equal(after.find((s) => s.id === a.id).capacity, 7);
  assert.equal(!!after.find((s) => s.id === b.id).enabled, false);
  assert.equal(after.find((s) => s.id === b.id).code, b.code, 'il codice della pista non si cambia dal touchscreen');

  const v = await kiosk('POST', '/api/kiosk/maintenance/vend', { code: a.code });
  assert.equal(v.status, 200);
  assert.equal(v.body.ok, true);
  assert.equal((await kiosk('POST', '/api/kiosk/maintenance/vend', { code: '00' })).body.code, 'NO_SLOT');

  const t = await kiosk('POST', '/api/kiosk/maintenance/slot-test', { codes: [a.code], pause_s: 1 });
  assert.equal(t.status, 200, JSON.stringify(t.body));
  for (let i = 0; i < 50 && (await kiosk('GET', '/api/kiosk/maintenance')).body.slot_test.run.status === 'running'; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal((await kiosk('GET', '/api/kiosk/maintenance')).body.slot_test.run.status, 'done');
  // Le erogazioni di manutenzione non sono giocate e non cambiano le scorte del concorso.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plays').get().n, 0);
});

test('uscita dal touchscreen: il gioco riprende; senza manutenzione il test delle piste torna vietato col concorso in corso', async () => {
  const off = await kiosk('POST', '/api/kiosk/maintenance/exit');
  assert.equal(off.body.active, false);
  assert.equal((await kiosk('GET', '/api/kiosk/state')).body.ready, true);
  assert.equal((await kiosk('GET', '/api/kiosk/maintenance/slot-test')).status, 409);
  const adm = client();
  await adm('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  assert.match((await adm('GET', '/api/machine/slot-test')).body.blocked, /in corso/);
  assert.equal((await kiosk('POST', '/api/kiosk/play', { code })).status, 200);
  const ev = db
    .prepare("SELECT message FROM events WHERE type LIKE 'maintenance.%' ORDER BY id")
    .all()
    .map((e) => e.message);
  assert.equal(ev.length, 2);
  assert.match(ev[0], /attivata fino alle 12:00.*non viene toccato/);
  assert.match(ev[1], /dal touchscreen/);
});

test('scadenza automatica e gestione utenti: resta sempre almeno un amministratore', async () => {
  const adm = client();
  await adm('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  await adm('POST', '/api/maintenance', { minutes: 30 });
  clock = '2027-01-05 11:31:00';
  assert.equal((await kiosk('GET', '/api/kiosk/state')).body.reason, null);
  assert.equal((await adm('POST', '/api/maintenance', { minutes: 7 })).status, 400);

  const list = (await adm('GET', '/api/users')).body.users;
  const me = list.find((u) => u.username === 'admin');
  assert.equal((await adm('PUT', `/api/users/${me.id}`, { role: 'operator' })).body.error, 'Deve restare almeno un amministratore');
  assert.equal((await adm('DELETE', `/api/users/${me.id}`)).status, 400);
  const u = await adm('POST', '/api/users', { username: 'tecnico', password: 'password123', role: 'admin' });
  assert.equal(u.status, 201);
  assert.equal((await adm('PUT', `/api/users/${me.id}`, { role: 'operator' })).status, 200);
  // Il ruolo cambia subito, anche con la sessione già aperta.
  assert.equal((await adm('POST', '/api/maintenance', { minutes: 30 })).status, 403);
});
