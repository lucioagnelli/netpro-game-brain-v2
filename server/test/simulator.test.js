// Simulatore del concorso: segue piano e regola di refill senza toccare giocate, codici, scorte.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { getMachine, updateSlots } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { saveRefillSettings } from '../src/services/refill.js';
import { simulateContest } from '../src/services/simulator.js';

const T0 = '2027-01-01 08:00:00';

function setup(total = 100) {
  const db = openDb(':memory:');
  const m = getMachine(db);
  updateSlots(
    db,
    m.slots.map((s, i) => ({ id: s.id, capacity: 5, enabled: i < 4 })),
    'test',
    T0,
  ); // 4 piste da 5: capienza 20
  const c = createContest(db, { name: 'Sim', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: total }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  return { db, c };
}

/** Ripercorre gli eventi e controlla che le piste non vadano mai sotto zero né oltre la capienza. */
function replay(r) {
  const cap = new Map(r.machine.slots.map((s) => [s.code, s.capacity]));
  const st = new Map(r.machine.slots.filter((s) => s.used).map((s) => [s.code, 0]));
  let spread = 0;
  for (const e of r.events) {
    if (e.fill) for (const [code, n] of e.fill) st.set(code, st.get(code) + n);
    if (e.k === 'win') st.set(e.slot, st.get(e.slot) - 1);
    for (const [code, v] of st) assert.ok(v >= 0 && v <= cap.get(code), `pista ${code}: ${v}`);
    if (e.k === 'win') spread = Math.max(spread, Math.max(...st.values()) - Math.min(...st.values()));
  }
  return spread;
}

test('refill come da calendario: tutti i premi escono, piste svuotate in modo uniforme, nulla viene toccato', () => {
  const { db, c } = setup();
  saveRefillSettings(db, c.id, { refill_mode: 'threshold', refill_unit: 'slot', refill_threshold: 1 }, 'test', T0);
  const r = simulateContest(db, c.id, { seed: 7 }, T0);
  assert.equal(r.summary.wins, 100);
  assert.equal(r.summary.empty, 0);
  assert.equal(r.summary.initial, 20);
  // Refill quando restano 4 pezzi (1 per pista): 16 pezzi alla volta, l'ultimo solo quanto serve.
  assert.equal(r.summary.initial + r.summary.refill_pieces, 100);
  assert.ok(r.events.filter((e) => e.k === 'refill').every((e) => e.before === 4));
  assert.ok(replay(r) <= 1, 'le piste restano allineate (al massimo un pezzo di differenza)');
  // Stessa estrazione con lo stesso seme.
  assert.deepEqual(simulateContest(db, c.id, { seed: 7 }, T0).events, r.events);
  // Nessun effetto sul concorso.
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM plays').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM stock_loads').get().n, 0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM winning_moments WHERE play_id IS NOT NULL').get().n, 0);
});

test('operatore in ritardo o una volta al giorno: compaiono le vincite a macchina vuota', () => {
  const { db, c } = setup();
  const late = simulateContest(db, c.id, { refill: 'morning', seed: 3 }, T0);
  assert.equal(late.summary.wins + late.summary.empty, 100);
  assert.ok(late.summary.empty > 0, 'con un solo passaggio al mattino la macchina resta vuota nel pomeriggio');
  assert.ok(
    late.events.filter((e) => e.k === 'refill').every((e) => e.t.slice(11) === '09:00:00' || e.t.slice(11) === '10:00:00'),
    "refill solo all'apertura",
  );
  replay(late);
  const ontime = simulateContest(db, c.id, { refill: 'plan', seed: 3 }, T0);
  assert.equal(ontime.summary.empty, 0);
});

test('con le giocate al giorno: momenti vinti dalla giocata successiva, persi a fine giornata se il concorso lo prevede', () => {
  const { db, c } = setup(60);
  const carry = simulateContest(db, c.id, { traffic: 'plays', plays_per_day: 30, seed: 5 }, T0);
  assert.equal(carry.summary.wins + carry.summary.empty + carry.summary.unassigned, 60);
  assert.ok(carry.summary.wait_avg_s > 0);
  assert.equal(
    carry.summary.plays,
    carry.daily.reduce((a, d) => a + d.plays, 0),
  );
  // Giocate non vincenti: tutte le giocate tranne quelle che hanno vinto un momento.
  assert.equal(carry.summary.losing, carry.summary.plays - carry.summary.wins - carry.summary.empty);
  assert.equal(carry.plays.lose_xs.length, carry.summary.losing);
  assert.equal(
    carry.plays.lose.reduce((a, b) => a + b, 0),
    carry.summary.losing,
  );
  assert.equal(
    carry.plays.win.reduce((a, b) => a + b, 0),
    carry.summary.wins + carry.summary.empty,
  );
  assert.equal(
    carry.daily.reduce((a, d) => a + d.losing, 0),
    carry.summary.losing,
  );
  assert.equal(simulateContest(db, c.id, {}, T0).plays, null, 'senza giocate al giorno non ci sono giocate non vincenti');
  replay(carry);

  db.prepare("UPDATE contests SET rollover = 'same_day' WHERE id = ?").run(c.id);
  const few = simulateContest(db, c.id, { traffic: 'plays', plays_per_day: 4, seed: 5 }, T0);
  assert.ok(few.summary.lost > 0, 'con poche giocate alcuni momenti decadono');
  assert.equal(few.summary.wins + few.summary.empty + few.summary.lost, 60);
  // I pezzi caricati non superano i premi che escono davvero.
  assert.ok(few.summary.initial + few.summary.refill_pieces <= few.summary.wins + few.summary.empty);
  replay(few);
});

test('senza piano vincite la simulazione non parte', () => {
  const db = openDb(':memory:');
  const c = createContest(db, { name: 'NoPlan', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-05', total_prizes: 5 }, 'test', T0);
  assert.throws(() => simulateContest(db, c.id, {}, T0), /Genera prima il piano/);
});
