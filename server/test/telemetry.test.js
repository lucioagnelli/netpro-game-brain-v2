import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { openDb } from '../src/db.js';
import { getMachine, updateComm } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play, setDelivery } from '../src/services/plays.js';
import { Telemetry, saveTelemetryConfig, getTelemetryConfig } from '../src/telemetry/publisher.js';
import { verifyPayload } from '../src/telemetry/signature.js';

const T0 = '2027-01-01 08:00:00';
const LATE = '2027-01-10 19:59:00';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** Attende (al massimo 3 s) che la condizione sia vera: sul Raspberry i calcoli richiedono qualche decina di ms. */
async function until(fn) {
  for (let i = 0; i < 300 && !fn(); i++) await sleep(10);
}

/** Client MQTT finto: registra i messaggi; `online` simula la rete; `ackDelay` il tempo di conferma. */
function fakeMqtt() {
  const sent = [];
  let client;
  const connect = (url, opts) => {
    client = Object.assign(new EventEmitter(), {
      url,
      opts,
      connected: false,
      publishAsync(topic, payload, o) {
        if (!client.connected) return new Promise(() => {}); // senza rete la conferma non arriva
        // Ogni messaggio deve essere firmato con la chiave della macchina, per il proprio topic.
        const body = verifyPayload('chiave', topic, payload);
        if (body == null) throw new Error(`messaggio non firmato correttamente su ${topic}`);
        sent.push({ topic, payload: JSON.parse(body), retain: o.retain });
        return sleep(1);
      },
      endAsync: async () => {},
    });
    return client;
  };
  const up = () => {
    client.connected = true;
    client.emit('connect');
  };
  const down = () => {
    client.connected = false;
    client.emit('close');
  };
  return { connect, sent, up, down, get client() { return client; } };
}

function setup() {
  const db = openDb(':memory:');
  getMachine(db);
  updateComm(db, { driver: 'none', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', T0);
  const c = createContest(db, { name: 'Tele', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 3 }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 10 }, 'test', T0);
  const codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  return { db, c, codes };
}

test('configurazione: stringa di collegamento, password e chiave mai restituite, nuova identità = reinvio completo', () => {
  const { db } = setup();
  assert.throws(() => saveTelemetryConfig(db, { enabled: true }, 'a', T0), /stringa di collegamento/);
  assert.throws(() => saveTelemetryConfig(db, { link: 'http://x' }, 'a', T0), /incompleta/);
  assert.throws(() => saveTelemetryConfig(db, { link: 'mqtts://npgb-machines:pw@abc.hivemq.cloud:8883' }, 'a', T0), /incompleta/);
  const cfg = saveTelemetryConfig(db, { enabled: true, link: 'mqtts://npgb-machines:p%40ss@abc.s1.eu.hivemq.cloud:8883/?id=m-abc123&key=K3y_s3greta' }, 'a', T0);
  assert.equal(cfg.username, 'npgb-machines');
  assert.equal(cfg.machine_id, 'm-abc123');
  assert.equal(cfg.broker_url, 'mqtts://abc.s1.eu.hivemq.cloud:8883');
  assert.equal(cfg.has_password, true);
  assert.equal(cfg.has_key, true);
  assert.equal(cfg.password, undefined);
  assert.equal(cfg.sign_key, undefined);
  assert.deepEqual({ ...db.prepare('SELECT password, sign_key FROM telemetry').get() }, { password: 'p@ss', sign_key: 'K3y_s3greta' });
  db.prepare('UPDATE telemetry SET plays_seq = 5, events_id = 9').run();
  saveTelemetryConfig(db, { ...getTelemetryConfig(db), status_interval_s: 30 }, 'a', T0); // stessa identità
  assert.equal(db.prepare('SELECT plays_seq FROM telemetry').get().plays_seq, 5);
  saveTelemetryConfig(db, { ...getTelemetryConfig(db), machine_id: 'm-nuova1' }, 'a', T0);
  assert.equal(db.prepare('SELECT plays_seq FROM telemetry').get().plays_seq, 0);
});

test('invio: stato, statistiche, giocate con le consegne; nulla si perde se la rete cade', async () => {
  const { db, codes } = setup();
  saveTelemetryConfig(db, { enabled: true, link: 'mqtt://npgb-machines:pw@127.0.0.1:1883/?id=m-abc123&key=chiave' }, 'a', T0);
  const f = fakeMqtt();
  const t = new Telemetry({ db, now: () => LATE, connect: f.connect, dataDir: '/tmp', app: { version: 'x' } });
  t.start();
  assert.equal(f.client.opts.will.topic, 'npgb/v1/m-abc123/online');
  assert.equal(f.client.opts.will.retain, true);
  assert.equal(f.client.opts.username, 'npgb-machines');
  assert.equal(JSON.parse(verifyPayload('chiave', 'npgb/v1/m-abc123/online', f.client.opts.will.payload)).online, false);
  const r1 = play(db, { code: codes[0] }, LATE);
  f.up();
  await until(() => f.sent.some((m) => m.topic.endsWith('/events')));
  const topics = f.sent.map((m) => m.topic);
  for (const k of ['online', 'status', 'contests', 'slots', 'plays', 'events']) assert.ok(topics.includes(`npgb/v1/m-abc123/${k}`), k);
  const slots = f.sent.find((m) => m.topic.endsWith('/slots')).payload;
  assert.equal(slots.contest.name, 'Tele');
  assert.equal(slots.slots.length, slots.rows * slots.cols);
  // Nessun carico registrato: piste usate con scorta non nota.
  assert.equal(slots.tracked, false);
  assert.ok(slots.slots.some((x) => x.used && x.stock === null));
  assert.ok(topics.some((x) => x.startsWith('npgb/v1/m-abc123/stats/')));
  const status = f.sent.find((m) => m.topic.endsWith('/status')).payload;
  assert.equal(status.contest.name, 'Tele');
  assert.equal(status.today.plays, 1);
  assert.equal(f.sent.find((m) => m.topic.endsWith('/plays')).payload.plays[0].code, codes[0]);

  // Nessuna novità: l'invio successivo non manda nulla (e non resta bloccato).
  f.sent.length = 0;
  await t.sync();
  assert.equal(f.sent.length, 0);

  // La consegna aggiorna la giocata già inviata: viene rimandata.
  setDelivery(db, r1.playId, { status: 'delivered', slot: '11' }, 'test', LATE);
  await t.sync();
  const upd = f.sent.find((m) => m.topic.endsWith('/plays')).payload.plays;
  assert.equal(upd.length, 1);
  assert.equal(upd[0].delivery, 'delivered');

  // Rete assente: giocate trattenute e inviate alla riconnessione.
  f.down();
  play(db, { code: codes[1] }, LATE);
  play(db, { code: codes[2] }, LATE);
  await t.sync();
  assert.equal(t.info().pending.plays, 2);
  f.sent.length = 0;
  f.up();
  await until(() => t.info().pending.plays === 0);
  assert.equal(t.info().pending.plays, 0);
  assert.equal(f.sent.filter((m) => m.topic.endsWith('/plays')).flatMap((m) => m.payload.plays).length, 2);

  // Statistiche invariate: dopo la prima pubblicazione della connessione non si ripetono.
  f.sent.length = 0;
  await t.publishStats();
  assert.equal(f.sent.length, 0);
  await t.stop();
});
