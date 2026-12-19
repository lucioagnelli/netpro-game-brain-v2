import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { getMachine } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play, setDelivery } from '../src/services/plays.js';
import { addStockLoad } from '../src/services/refill.js';
import { setPrizeMode, createPrize, assignSlots } from '../src/services/prizes.js';
import { slotStock } from '../src/services/slotstock.js';
import { pickSlot } from '../src/machine/controller.js';

const T0 = '2027-01-01 10:00:00';
const LATE = '2027-01-10 23:00:00'; // tutti i momenti vincenti sono passati: ogni giocata vince

function setup() {
  const db = openDb(':memory:');
  getMachine(db);
  const c = createContest(db, { name: 'Scorte', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 20 }, 'test', T0);
  generateBatch(db, c.id, { quantity: 30 }, 'test', T0);
  const codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  return { db, c, codes };
}

/** Giocata vincente erogata dalla pista scelta come farebbe la macchina (la più carica). */
function winAndDeliver(db, c, code, prizeId = null) {
  const r = play(db, { code }, LATE);
  assert.equal(r.result, 'win');
  const slot = pickSlot(db, c.id, prizeId);
  setDelivery(db, r.playId, { status: 'delivered', slot: slot.code }, 'test', LATE);
  return slot;
}

test('premio unico: scorte dai carichi reali, piste svuotate in modo uniforme, refill fino alla capienza', () => {
  const { db, c, codes } = setup();
  generatePlan(db, c.id, 'test', T0);
  const m = getMachine(db);
  const cap = m.summary.capacity;
  let s = slotStock(db, c.id);
  // Nessun carico registrato: scorta non nota.
  assert.equal(s.tracked, false);
  assert.equal(s.untracked, m.summary.enabled);
  assert.ok(s.slots.filter((x) => x.used).every((x) => x.stock === null));

  // Carico parziale: 1 pezzo per pista (non "piene").
  addStockLoad(db, c.id, { kind: 'load', quantity: m.summary.enabled }, 'test', '2027-01-04 07:00:00');
  s = slotStock(db, c.id);
  assert.equal(s.tracked, true);
  assert.equal(s.totals.stock, m.summary.enabled);
  assert.ok(s.slots.filter((x) => x.used).every((x) => x.stock === 1));
  // Refill fino alla capienza.
  addStockLoad(db, c.id, { kind: 'refill', quantity: cap - m.summary.enabled }, 'test', '2027-01-04 08:00:00');
  for (let i = 0; i < 12; i++) winAndDeliver(db, c, codes[i]);
  s = slotStock(db, c.id);
  assert.equal(s.tracked, true);
  assert.equal(s.totals.stock, cap - 12);
  // Le erogazioni si distribuiscono: nessuna pista ha perso più di un pezzo.
  assert.ok(s.slots.filter((x) => x.used).every((x) => x.capacity - x.stock <= 1));
  assert.equal(s.slots.filter((x) => x.used && x.stock < x.capacity).length, 12);

  // Pista disattivata: non conta.
  db.prepare('UPDATE machine_slots SET enabled = 0 WHERE id = ?').run(m.slots[0].id);
  s = slotStock(db, c.id);
  assert.equal(s.slots[0].used, false);
  assert.equal(s.slots[0].stock, null);
});

test('premi per pista: solo le piste assegnate, ognuna col suo premio', () => {
  const { db, c, codes } = setup();
  setPrizeMode(db, c.id, 'multi', 'test', T0);
  const m = getMachine(db);
  const p = createPrize(db, c.id, { name: 'Buono 10€', quantity: 20, color: 'teal' }, 'test', T0);
  const prizeId = p.id ?? p.prizes?.at(-1)?.id ?? db.prepare('SELECT id FROM prizes').get().id;
  const ids = m.slots.slice(0, 3).map((x) => x.id);
  assignSlots(db, c.id, { prizeId, slotIds: ids }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  const cap3 = m.slots.slice(0, 3).reduce((n, x) => n + x.capacity, 0);
  addStockLoad(db, c.id, { kind: 'load', quantity: cap3, prize_id: prizeId }, 'test', '2027-01-04 07:00:00');
  for (let i = 0; i < 4; i++) winAndDeliver(db, c, codes[i], prizeId);
  const s = slotStock(db, c.id);
  const used = s.slots.filter((x) => x.used);
  assert.equal(used.length, 3);
  assert.ok(used.every((x) => x.prize.name === 'Buono 10€'));
  assert.equal(s.totals.capacity - s.totals.stock, 4);
  assert.equal(s.slots.find((x) => x.id === m.slots[5].id).used, false);
});
