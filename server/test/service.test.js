// Prove di gioco con codici di servizio: nessun effetto su codici clienti, momenti vincenti, scorte, statistiche.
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
import { slotStock } from '../src/services/slotstock.js';
import { contestStats } from '../src/services/stats.js';
import { simulatedAdimac } from '../src/machine/transports.js';
import { MachineController } from '../src/machine/controller.js';

const T0 = '2027-01-01 08:00:00'; // prima dell'inizio del concorso (4 gennaio)
let clock = T0;
let db, ctl, server, base, contest, customer;
let cookie = '';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

before(async () => {
  db = openDb(':memory:');
  await createUser(db, 'admin', 'password123', T0);
  getMachine(db);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', T0);
  contest = createContest(db, { name: 'Prove', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 5 }, 'test', T0);
  generatePlan(db, contest.id, 'test', T0);
  generateBatch(db, contest.id, { quantity: 10 }, 'test', T0);
  customer = db
    .prepare('SELECT code FROM codes')
    .all()
    .map((r) => r.code);
  ctl = new MachineController({ db, now: () => clock, factories: { simAdimac: () => simulatedAdimac({ vendMs: 20 }) } });
  await ctl.start();
  const app = createApp({
    db,
    sessionSecret: 's'.repeat(40),
    playApiKey: 'k'.repeat(40),
    now: () => clock,
    machine: ctl,
    clockOk: () => true,
    kioskGuard: createKioskGuard({ maxFails: 50 }),
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await ctl.stop();
});

async function call(method, url, body) {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json', cookie }, body: body == null ? undefined : JSON.stringify(body) });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  return { status: res.status, body: await res.json() };
}

test('modalità prova: gioco prima della partenza, solo codici di servizio, nessun effetto sul concorso', async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  const before = { stock: slotStock(db, contest.id).totals.stock, moments: db.prepare('SELECT COUNT(*) n FROM winning_moments WHERE play_id IS NOT NULL').get().n };

  // Prima dell'inizio il touchscreen è fuori servizio.
  assert.equal((await call('GET', '/api/kiosk/state')).body.reason, 'NO_CONTEST');

  const batch = (await call('POST', `/api/contests/${contest.id}/service/batches`, { label: 'Tecnici', quantity: 2, outcome: 'win' })).body;
  assert.equal(batch.codes.length, 2);
  assert.ok(batch.codes.every((c) => !customer.includes(c)));
  const alt = (await call('POST', `/api/contests/${contest.id}/service/batches`, { quantity: 1, outcome: 'alternate' })).body.codes[0];

  // Senza modalità prova il codice di servizio è rifiutato (e non tocca i codici clienti).
  clock = '2027-01-05 10:00:00';
  assert.equal((await call('POST', '/api/kiosk/play', { code: batch.codes[0] })).body.result, 'invalid');
  clock = T0;

  const tm = (await call('POST', `/api/contests/${contest.id}/test-mode`, { minutes: 30 })).body;
  assert.equal(tm.active, true);
  assert.equal(tm.until, '2027-01-01 08:30:00');
  const st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, true);
  assert.equal(st.test.until, '2027-01-01 08:30:00');
  assert.equal(st.contest.id, contest.id);

  // Vincita di prova: erogata dalla macchina (simulata). Il codice si può riusare.
  for (let i = 0; i < 2; i++) {
    const r = (await call('POST', '/api/kiosk/play', { code: batch.codes[0] })).body;
    assert.equal(r.result, 'win');
    assert.match(r.playId, /^T\d+$/);
    let d;
    for (let k = 0; k < 50; k++) {
      d = (await call('GET', `/api/kiosk/plays/${r.playId}`)).body;
      if (d.delivery !== 'pending') break;
      await sleep(20);
    }
    assert.equal(d.delivery, 'delivered');
  }
  // Alterna: vince, poi non vince.
  assert.equal((await call('POST', '/api/kiosk/play', { code: alt })).body.result, 'win');
  assert.equal((await call('POST', '/api/kiosk/play', { code: alt })).body.result, 'lose');

  // Un codice cliente in modalità prova non viene accettato né bruciato.
  assert.equal((await call('POST', '/api/kiosk/play', { code: customer[0] })).body.result, 'invalid');
  assert.equal(db.prepare('SELECT status FROM codes WHERE code = ?').get(customer[0]).status, 'available');

  // Nessun effetto su concorso, scorte, statistiche.
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plays').get().n, 0);
  assert.equal(db.prepare("SELECT COUNT(*) n FROM codes WHERE status != 'available'").get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM winning_moments WHERE play_id IS NOT NULL').get().n, before.moments);
  assert.equal(slotStock(db, contest.id).totals.stock, before.stock);
  assert.equal(contestStats(db, contest.id, clock).totals.plays, 0);

  // Registro delle prove.
  const sv = (await call('GET', `/api/contests/${contest.id}/service`)).body;
  assert.deepEqual(
    sv.plays.map((p) => p.result),
    ['rejected', 'lose', 'win', 'win', 'win', 'rejected'],
  );
  assert.equal(sv.plays[0].reason, 'CUSTOMER_CODE');
  assert.equal(sv.plays.at(-1).reason, 'TEST_MODE_OFF');
  assert.ok(sv.plays.filter((p) => p.result === 'win').every((p) => p.delivery === 'delivered' && p.slot_code));
  assert.equal(sv.batches.find((b) => b.label === 'Tecnici').codes[0].uses, 2);

  // Scadenza automatica: dopo "until" il touchscreen torna normale.
  clock = '2027-01-01 08:31:00';
  assert.equal((await call('GET', '/api/test-mode')).body.active, false);
  assert.equal((await call('GET', '/api/kiosk/state')).body.reason, 'NO_CONTEST');

  // Fine manuale e lotto annullato.
  clock = T0;
  await call('POST', `/api/contests/${contest.id}/test-mode`, { minutes: 10 });
  assert.equal((await call('DELETE', '/api/test-mode')).body.active, false);
  await call('POST', `/api/contests/${contest.id}/test-mode`, { minutes: 10 });
  await call('POST', `/api/contests/${contest.id}/service/batches/${batch.id}/void`);
  assert.equal((await call('POST', '/api/kiosk/play', { code: batch.codes[1] })).body.result, 'invalid');
  await call('DELETE', '/api/test-mode');
});

test('i nuovi lotti clienti non riusano i codici di servizio', () => {
  const svc = new Set(
    db
      .prepare('SELECT code FROM service_codes')
      .all()
      .map((r) => r.code),
  );
  generateBatch(db, contest.id, { quantity: 500 }, 'test', T0);
  const clash = db
    .prepare('SELECT code FROM codes')
    .all()
    .filter((r) => svc.has(r.code));
  assert.equal(clash.length, 0);
});

test('riavvio: fuori da systemd rifiutato, sotto systemd esegue il comando giusto', async () => {
  const { systemAction } = await import('../src/services/system.js');
  const ran = [];
  const run = async (cmd, args) => ran.push([cmd, ...args].join(' '));
  delete process.env.INVOCATION_ID;
  await assert.rejects(systemAction(db, 'kiosk', { run, actor: 'a', now: T0 }), /solo sul Raspberry/);
  process.env.NPGB_SYSTEM_ACTIONS = '1';
  try {
    await systemAction(db, 'kiosk', { run, actor: 'a', now: T0 });
    await systemAction(db, 'reboot', { run, actor: 'a', now: T0, later: (fn) => fn() });
    await assert.rejects(systemAction(db, 'app', { run, machine: { busy: true }, actor: 'a', now: T0 }), /Erogazione/);
    await assert.rejects(systemAction(db, 'xyz', { run, actor: 'a', now: T0 }), /non valida/);
  } finally {
    delete process.env.NPGB_SYSTEM_ACTIONS;
  }
  await sleep(10);
  assert.deepEqual(ran, ['sudo -n systemctl restart npgb-kiosk', 'sudo -n systemctl reboot']);
});

test('modalità prova in un concorso senza codici: giocata con un tocco, esito scelto, niente lotti di servizio', async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  clock = T0;
  const touch = createContest(db, { name: 'Tocco', venue: 'Centro', start_date: '2027-01-12', end_date: '2027-01-15', total_prizes: 5, use_codes: false }, 'test', T0);
  generatePlan(db, touch.id, 'test', T0);
  assert.equal(getContestRow(touch.id).use_codes, 0);

  // Niente lotti di servizio per un concorso senza codici.
  const b = await call('POST', `/api/contests/${touch.id}/service/batches`, { quantity: 2, outcome: 'win' });
  assert.equal(b.status, 400);
  assert.equal(b.body.code, 'NO_CODES');

  const tm = (await call('POST', `/api/contests/${touch.id}/test-mode`, { minutes: 30, outcome: 'alternate' })).body;
  assert.equal(tm.active, true);
  assert.equal(tm.use_codes, false);
  assert.equal(tm.outcome, 'alternate');
  const st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, true);
  assert.equal(st.contest.use_codes, false);

  // Con un tocco (nessun codice): alterna vincita e non vincita; la vincita viene erogata.
  const r1 = (await call('POST', '/api/kiosk/play', {})).body;
  assert.equal(r1.result, 'win');
  assert.match(r1.playId, /^T\d+$/);
  let d;
  for (let k = 0; k < 50; k++) {
    d = (await call('GET', `/api/kiosk/plays/${r1.playId}`)).body;
    if (d.delivery !== 'pending') break;
    await sleep(20);
  }
  assert.equal(d.delivery, 'delivered');
  assert.equal((await call('POST', '/api/kiosk/play', {})).body.result, 'lose');

  // Nessun effetto sul concorso.
  assert.equal(db.prepare('SELECT COUNT(*) n FROM plays WHERE contest_id = ?').get(touch.id).n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) n FROM winning_moments WHERE contest_id = ? AND play_id IS NOT NULL').get(touch.id).n, 0);
  const sv = (await call('GET', `/api/contests/${touch.id}/service`)).body;
  assert.deepEqual(
    sv.plays.map((p) => p.result),
    ['lose', 'win'],
  );
  assert.ok(sv.plays.every((p) => p.code === '' && p.batch_id === null));
  await call('DELETE', '/api/test-mode');
});

const getContestRow = (id) => db.prepare('SELECT use_codes FROM contests WHERE id = ?').get(id);
