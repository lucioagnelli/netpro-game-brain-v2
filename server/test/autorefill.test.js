// Refill secondo il piano: carico iniziale e refill considerati automaticamente, senza registrazione.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { getMachine, updateSlots } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { getRefill, saveRefillSettings, addStockLoad } from '../src/services/refill.js';
import { slotStock, pickSlotByStock } from '../src/services/slotstock.js';

const T0 = '2027-01-01 08:00:00';

/** Macchina piccola: 4 piste attive da 5 pezzi (capienza 20). */
function setup() {
  const db = openDb(':memory:');
  const m = getMachine(db);
  updateSlots(
    db,
    m.slots.map((s, i) => ({ id: s.id, capacity: 5, enabled: i < 4 })),
    'test',
    T0,
  );
  return db;
}

/** Vincita erogata dalla pista scelta come farebbe la macchina. */
function win(db, contestId, at) {
  const slot = pickSlotByStock(db, contestId);
  db.prepare("INSERT INTO plays (contest_id, played_at, result, delivery, slot_code, source) VALUES (?, ?, 'win', 'delivered', ?, 'test')").run(contestId, at, slot.code);
}

test('a macchina vuota: carico iniziale e refill automatici, scorte coerenti, carichi non registrabili', () => {
  const db = setup();
  const c = createContest(db, { name: 'Auto', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 26 }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  saveRefillSettings(db, c.id, { refill_mode: 'empty', auto_refill: true }, 'test', T0);

  // Prima dell'inizio: carico iniziale da fare (20 pezzi), nessun carico già considerato.
  let r = getRefill(db, c.id, T0);
  assert.equal(r.auto_refill, true);
  assert.equal(r.initial_load.quantity, 20);
  assert.equal(r.loads.length, 0);
  assert.throws(() => addStockLoad(db, c.id, { kind: 'load', quantity: 20 }, 'test', T0), /refill secondo il piano/);

  // 20 vincite: la macchina si svuota e si considera riempita con i 6 premi ancora da erogare.
  for (let i = 0; i < 20; i++) win(db, c.id, `2027-01-04 10:${String(i).padStart(2, '0')}:00`);
  const now = '2027-01-04 12:00:00';
  r = getRefill(db, c.id, now);
  assert.equal(r.tracked, true);
  assert.deepEqual(
    r.loads.map((l) => [l.kind, l.quantity]),
    [
      ['refill', 6],
      ['load', 20],
    ],
  );
  assert.equal(r.stock, 6);
  const st = slotStock(db, c.id);
  assert.equal(st.tracked, true);
  assert.equal(st.totals.stock, 6);
  assert.equal(st.totals.mismatch, 0);
  // Piste svuotate in modo uniforme e riempite di nuovo partendo dalle più vuote.
  const stocks = st.slots.filter((s) => s.used).map((s) => s.stock);
  assert.ok(Math.max(...stocks) - Math.min(...stocks) <= 1, stocks.join(','));
});

test('sotto una soglia per pista: refill quando restano 1 pezzo per pista; disattivandolo tornano i carichi registrati', () => {
  const db = setup();
  const c = createContest(db, { name: 'Soglia', venue: 'Centro', start_date: '2027-02-04', end_date: '2027-02-10', total_prizes: 100 }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  saveRefillSettings(db, c.id, { refill_mode: 'threshold', refill_unit: 'slot', refill_threshold: 1, auto_refill: true }, 'test', T0);
  for (let i = 0; i < 16; i++) win(db, c.id, `2027-02-04 10:${String(i).padStart(2, '0')}:00`);
  // Dopo 16 vincite restano 4 pezzi (1 per pista): refill di 16, scorta di nuovo 20.
  const r = getRefill(db, c.id, '2027-02-04 12:00:00');
  assert.deepEqual(
    r.loads.map((l) => [l.kind, l.quantity]),
    [
      ['refill', 16],
      ['load', 20],
    ],
  );
  assert.equal(r.stock, 20);
  assert.equal(slotStock(db, c.id).totals.stock, 20);

  saveRefillSettings(db, c.id, { refill_mode: 'threshold', refill_unit: 'slot', refill_threshold: 1, auto_refill: false }, 'test', T0);
  const m = getRefill(db, c.id, '2027-02-04 12:00:00');
  assert.equal(m.auto_refill, false);
  assert.equal(m.loads.length, 0);
  assert.equal(slotStock(db, c.id).tracked, false);
});
