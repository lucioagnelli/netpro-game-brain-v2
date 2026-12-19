// Test di laboratorio delle piste: sequenziale, vietato con concorso in corso, interrompibile.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { simulatedAdimac } from '../src/machine/transports.js';
import { MachineController } from '../src/machine/controller.js';
import { SlotTest } from '../src/machine/slottest.js';
import { updateComm, getMachine, updateMachine } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';

async function setup(clock) {
  const db = openDb(':memory:');
  getMachine(db);
  updateMachine(db, { ...getMachine(db), rows: 2, cols: 3 }, 'test', clock.now);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', clock.now);
  const sims = {};
  const ctl = new MachineController({ db, now: () => clock.now, factories: { simAdimac: () => (sims.adimac = simulatedAdimac({ vendMs: 5 })) } });
  await ctl.start();
  const t = new SlotTest({ db, now: () => clock.now, ctl, sleep: (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 5))) });
  return { db, ctl, sims, t };
}
const until = async (fn) => {
  for (let i = 0; i < 400 && !fn(); i++) await new Promise((r) => setTimeout(r, 10));
};

test('test delle piste: tutte in ordine, con conferma; vietato con concorso in corso', async () => {
  const clock = { now: '2027-01-01 10:00:00' };
  const { db, ctl, sims, t } = await setup(clock);
  db.prepare("UPDATE machine_slots SET enabled = 0 WHERE code = '13'").run();
  t.start({ pause_s: 1 }, 'tecnico');
  assert.throws(() => t.start({}, 'altro'), /già in corso/);
  await until(() => !t.running);
  assert.equal(t.run.status, 'done');
  assert.deepEqual(sims.adimac.vends, ['11', '12', '21', '22', '23']); // sequenziale, pista disattivata esclusa
  assert.ok(t.run.results.every((r) => r.ok && r.acked === true));
  assert.match(db.prepare("SELECT message FROM events WHERE type = 'machine.slot_test' ORDER BY id DESC").get().message, /completato: 5\/5 erogazioni, 5 confermate/);

  // Piste scelte e ripetizioni.
  t.start({ codes: ['21', '11'], repeat: 2, pause_s: 1 }, 'tecnico');
  await until(() => !t.running);
  assert.deepEqual(sims.adimac.vends.slice(5), ['11', '11', '21', '21']);

  // Concorso in corso: vietato.
  createContest(db, { name: 'Natale', venue: 'C', start_date: '2027-01-01', end_date: '2027-01-10', total_prizes: 5 }, 'test', clock.now);
  assert.match(t.blocker(), /Natale.*in corso/);
  assert.throws(() => t.start({}, 'tecnico'), /in corso/);
  await ctl.stop();
});

test('test delle piste: interrompibile', async () => {
  const clock = { now: '2027-01-01 10:00:00' };
  const { ctl, sims, t } = await setup(clock);
  t.sleep = (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 50)));
  t.start({ pause_s: 5 }, 'tecnico');
  await until(() => sims.adimac?.vends.length >= 1);
  t.stop('tecnico');
  await until(() => !t.running);
  assert.equal(t.run.status, 'stopped');
  assert.ok(t.run.done < t.run.total);
  await ctl.stop();
});
