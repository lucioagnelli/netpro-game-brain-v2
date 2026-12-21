// Concorsi senza codici: la giocata parte con un tocco dello schermo.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';
import { getMachine, updateComm } from '../src/services/machine.js';
import { createContest, updateContest, getContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play } from '../src/services/plays.js';
import { MachineController } from '../src/machine/controller.js';
import { simulatedAdimac } from '../src/machine/transports.js';

let clock = '2027-01-01 08:00:00';
let db, ctl, server, base;

before(async () => {
  db = openDb(':memory:');
  await createUser(db, 'admin', 'password123', clock);
  getMachine(db);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', clock);
  ctl = new MachineController({ db, now: () => clock, factories: { simAdimac: () => simulatedAdimac({ vendMs: 20 }) } });
  await ctl.start();
  const app = createApp({ db, sessionSecret: 's'.repeat(40), playApiKey: 'k'.repeat(40), now: () => clock, machine: ctl, clockOk: () => true });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await ctl.stop();
});

const call = async (method, url, body) => {
  const res = await fetch(base + url, { method, headers: { 'content-type': 'application/json' }, body: body == null ? undefined : JSON.stringify(body) });
  return { status: res.status, body: await res.json() };
};

test('concorso senza codici: giocata con un tocco, pausa minima, codici non generabili, modo bloccato dopo le giocate', async () => {
  const c = createContest(db, { name: 'Tocco', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 3, use_codes: false, play_pause_s: 20 }, 'test', clock);
  assert.equal(getContest(db, c.id, clock).use_codes, false);
  assert.throws(() => generateBatch(db, c.id, { quantity: 10 }, 'test', clock), /non usa i codici/);
  generatePlan(db, c.id, 'test', clock);

  // Il touchscreen sa che si gioca con un tocco.
  clock = '2027-01-04 23:00:00'; // tutti i momenti del primo giorno sono passati
  const st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, true, st.message);
  assert.equal(st.contest.use_codes, false);

  const r1 = await call('POST', '/api/kiosk/play', { touch: true });
  assert.equal(r1.status, 200);
  assert.ok(['win', 'lose'].includes(r1.body.result));
  const row = db.prepare('SELECT * FROM plays WHERE id = ?').get(r1.body.playId);
  assert.equal(row.code, null);
  assert.equal(row.result, r1.body.result);

  // Pausa minima: entro 20 s il touchscreen chiede di attendere.
  clock = '2027-01-04 23:00:12';
  const r2 = await call('POST', '/api/kiosk/play', { touch: true });
  assert.equal(r2.status, 429);
  assert.equal(r2.body.code, 'PLAY_PAUSE');
  assert.equal(r2.body.seconds, 8);
  clock = '2027-01-04 23:00:21';
  assert.equal((await call('POST', '/api/kiosk/play', { touch: true })).status, 200);

  // Dopo le giocate il modo di avvio non si cambia più; gli altri dati sì.
  assert.throws(() => updateContest(db, c.id, { use_codes: true }, 'test', clock), /non si può più cambiare/);
  assert.equal(updateContest(db, c.id, { notes: 'ok', play_pause_s: 5 }, 'test', clock).play_pause_s, 5);
});

test('concorso con codici: senza codice la giocata è rifiutata; il modo si cambia finché non ci sono giocate', () => {
  clock = '2027-02-01 08:00:00';
  const c = createContest(db, { name: 'Codici', venue: 'Centro', start_date: '2027-02-04', end_date: '2027-02-10', total_prizes: 3 }, 'test', clock);
  assert.equal(getContest(db, c.id, clock).use_codes, true);
  generatePlan(db, c.id, 'test', clock);
  clock = '2027-02-04 12:00:00';
  assert.equal(play(db, { code: '', source: 'test' }, clock).result, 'rejected');
  // Con una giocata (anche rifiutata) registrata il modo è bloccato.
  assert.throws(() => updateContest(db, c.id, { use_codes: false }, 'test', clock), /non si può più cambiare/);
  clock = '2027-03-01 08:00:00';
  const d = createContest(db, { name: 'Libero', venue: 'Centro', start_date: '2027-03-04', end_date: '2027-03-10', total_prizes: 3 }, 'test', clock);
  assert.equal(updateContest(db, d.id, { use_codes: false }, 'test', clock).use_codes, false);
});
