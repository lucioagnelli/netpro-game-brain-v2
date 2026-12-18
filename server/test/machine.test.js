import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { openDb } from '../src/db.js';
import { toBcd, encodeVend, decodeVend, hex } from '../src/machine/protocol.js';
import { simulatedAdimac, simulatedArduino } from '../src/machine/transports.js';
import { MachineController, pickSlot } from '../src/machine/controller.js';
import { updateComm, getMachine, updateMachine } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play } from '../src/services/plays.js';

const T0 = '2027-01-01 08:00:00';
const LATE = '2027-01-10 19:59:00'; // tutti i momenti vincenti sono scaduti
const COMM = { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300, arduino_enabled: true, arduino_port: '/dev/ttyACM0', arduino_baud: 9600, led_fx: true, led_timeout_ms: 1000 };

test('protocollo Adimac: selezione in BCD', () => {
  assert.equal(toBcd('38'), 0x38);
  assert.equal(toBcd('7'), 0x07);
  assert.equal(hex(encodeVend('11')), '00 21 11');
  assert.equal(hex(encodeVend('68')), '00 21 68');
  assert.equal(decodeVend(Buffer.from([0x00, 0x21, 0x45])), '45');
  assert.equal(decodeVend(Buffer.from([0x00, 0x22, 0x45])), null);
  assert.throws(() => encodeVend('100'), /da 0 a 99/);
  assert.throws(() => encodeVend('1a'), /non valida/);
});

/** Concorso con piano, codici e N vincite già pronte; macchina con il driver indicato. */
async function setup({ wins = 1, comm = {}, adimac = {}, arduino = {} } = {}) {
  const db = openDb(':memory:');
  getMachine(db);
  updateComm(db, { ...COMM, ...comm }, 'test', T0);
  const c = createContest(db, { name: 'Test', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: Math.max(wins, 1) }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: wins + 5 }, 'test', T0);
  const codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  const sims = {};
  const ctl = new MachineController({
    db,
    now: () => LATE,
    factories: {
      simAdimac: () => (sims.adimac = simulatedAdimac({ vendMs: 20, ...adimac })),
      simArduino: () => (sims.arduino = simulatedArduino({ fxMs: 20, ...arduino })),
    },
  });
  await ctl.start();
  return { db, c, codes, ctl, sims };
}

test('vincita: effetto LED, comando di erogazione, conferma e consegna registrata', async () => {
  const { db, codes, ctl, sims } = await setup();
  assert.equal(ctl.status().adimac.status, 'connected');
  assert.equal(ctl.status().arduino.status, 'connected');
  const r = play(db, { code: codes[0] }, LATE);
  assert.equal(r.result, 'win');
  const d = await ctl.deliverWin(r.playId);
  assert.equal(d.status, 'delivered');
  assert.equal(d.slot, '11');
  assert.deepEqual(sims.adimac.vends, ['11']);
  const p = db.prepare('SELECT * FROM plays WHERE id = ?').get(r.playId);
  assert.equal(p.delivery, 'delivered');
  assert.equal(p.slot_code, '11');
  // Sequenza sul filo: L -> E -> 00 21 11 -> aa 30 aa
  const wire = ctl.logBuf.filter((l) => l.dir === 'tx' || l.dir === 'rx').map((l) => `${l.device}:${l.dir}:${l.text.split('   ')[0]}`);
  assert.deepEqual(wire, ['arduino:tx:L', 'arduino:rx:E\\r\\n', 'adimac:tx:00 21 11', 'adimac:rx:aa 30 aa']);
  await ctl.stop();
});

test('conferma mancante: annotata in modalità "log", erogazione fallita in modalità "required"', async () => {
  const a = await setup({ adimac: { ack: false } });
  let r = play(a.db, { code: a.codes[0] }, LATE);
  let d = await a.ctl.deliverWin(r.playId);
  assert.equal(d.status, 'delivered');
  assert.match(d.note, /conferma della macchina non ricevuta/);
  await a.ctl.stop();

  const b = await setup({ adimac: { ack: false }, comm: { ack_mode: 'required' } });
  r = play(b.db, { code: b.codes[0] }, LATE);
  d = await b.ctl.deliverWin(r.playId);
  assert.equal(d.status, 'failed');
  assert.equal(b.db.prepare('SELECT delivery FROM plays WHERE id = ?').get(r.playId).delivery, 'failed');
  await b.ctl.stop();
});

test('Arduino che non risponde: si eroga comunque dopo il timeout del LED', async () => {
  const { db, codes, ctl } = await setup({ arduino: { fxMs: 60_000 }, comm: { led_timeout_ms: 500 } });
  const r = play(db, { code: codes[0] }, LATE);
  const d = await ctl.deliverWin(r.playId);
  assert.equal(d.status, 'delivered');
  assert.ok(ctl.logBuf.some((l) => l.text.includes('Nessuna fine effetto LED')));
  await ctl.stop();
});

test('più vincite contemporanee: erogate una alla volta, su piste diverse e bilanciate', async () => {
  const { db, codes, ctl, sims } = await setup({ wins: 12, comm: { arduino_enabled: false } });
  const m = getMachine(db);
  // Piste del primo ripiano con capienza ridotta: vanno usate per ultime.
  db.prepare('UPDATE machine_slots SET capacity = 2 WHERE row_idx = 1').run();
  const ids = codes.slice(0, 12).map((code) => play(db, { code }, LATE).playId);
  const results = await Promise.all(ids.map((id) => ctl.deliverWin(id)));
  assert.ok(results.every((x) => x.status === 'delivered'));
  const slots = results.map((x) => x.slot);
  assert.equal(new Set(slots).size, 12); // nessuna pista usata due volte
  assert.ok(slots.every((s) => !s.startsWith('1'))); // le piste da 2 pezzi restano per ultime
  assert.equal(sims.adimac.vends.length, 12);
  assert.equal(m.slots.length, 48);
  await ctl.stop();
});

test('scelta pista: stima dei pezzi dall\'ultimo refill, piste disattivate escluse', () => {
  const db = openDb(':memory:');
  getMachine(db);
  updateMachine(db, { ...getMachine(db), rows: 1, cols: 3 }, 'test', T0);
  const c = createContest(db, { name: 'T', venue: 'C', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 3 }, 'test', T0);
  db.prepare("UPDATE machine_slots SET enabled = 0 WHERE code = '11'").run();
  assert.equal(pickSlot(db, c.id).code, '12');
  db.prepare("INSERT INTO plays (contest_id, played_at, result, delivery, slot_code) VALUES (?, ?, 'win', 'delivered', '12')").run(c.id, '2027-01-04 10:00:00');
  assert.equal(pickSlot(db, c.id).code, '13');
  // Dopo un refill le piste tornano piene: conta solo l'uso più recente.
  db.prepare("INSERT INTO stock_loads (contest_id, at, kind, quantity) VALUES (?, '2027-01-04 11:00:00', 'refill', 1)").run(c.id);
  db.prepare("UPDATE machine_slots SET last_vend_at = '2027-01-04 10:00:00' WHERE code = '12'").run();
  assert.equal(pickSlot(db, c.id).code, '13');
});

test('driver "none": nessuna erogazione automatica, la consegna resta da fare a mano', async () => {
  const { db, codes, ctl } = await setup({ comm: { driver: 'none' } });
  const r = play(db, { code: codes[0] }, LATE);
  assert.equal(await ctl.deliverWin(r.playId), null);
  assert.equal(db.prepare('SELECT delivery FROM plays WHERE id = ?').get(r.playId).delivery, 'pending');
  await assert.rejects(() => ctl.testVend('11', 'test'), /disattivata/);
});

let hasSocat = false;
try {
  execFileSync('socat', ['-V'], { stdio: 'ignore' });
  hasSocat = true;
} catch {}

test('porta seriale reale (coppia virtuale socat): byte trasmessi e conferma ricevuta', { skip: !hasSocat && 'socat non installato' }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'npgb-serial-'));
  const ours = path.join(dir, 'raspberry');
  const theirs = path.join(dir, 'adimac');
  const socat = spawn('socat', [`pty,raw,echo=0,link=${ours}`, `pty,raw,echo=0,link=${theirs}`]);
  try {
    for (let i = 0; i < 50 && !(fs.existsSync(ours) && fs.existsSync(theirs)); i++) await new Promise((r) => setTimeout(r, 100));
    // Finta Adimac sull'altro capo: registra i byte e risponde aa 30 aa.
    const { SerialPort } = await import('serialport');
    const fake = new SerialPort({ path: theirs, baudRate: 9600, dataBits: 8, parity: 'none', stopBits: 2 });
    const received = [];
    fake.on('data', (d) => {
      received.push(...d);
      if (received.length % 3 === 0) setTimeout(() => fake.write(Buffer.from([0xaa, 0x30, 0xaa])), 30);
    });
    await new Promise((r) => fake.once('open', r));

    const db = openDb(':memory:');
    getMachine(db);
    updateMachine(db, { ...getMachine(db), serial_port: ours, baud_rate: 9600, data_bits: 8, parity: 'none', stop_bits: 2 }, 'test', T0);
    updateComm(db, { ...COMM, driver: 'serial', arduino_enabled: false, ack_mode: 'required', ack_timeout_ms: 2000 }, 'test', T0);
    const ctl = new MachineController({ db, now: () => LATE });
    await ctl.start();
    assert.equal(ctl.status().adimac.status, 'connected');
    const r = await ctl.testVend('38', 'test');
    assert.equal(r.ok, true);
    assert.equal(r.acked, true);
    assert.equal(hex(Buffer.from(received)), '00 21 38');
    await ctl.stop();
    await new Promise((res) => fake.close(() => res()));
  } finally {
    socat.kill();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
