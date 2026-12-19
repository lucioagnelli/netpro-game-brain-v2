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

test('erogazione casuale: piste svuotate allo stesso ritmo, piste vicine evitate, nessuna sequenza', () => {
  const sequences = [];
  for (let run = 0; run < 2; run++) {
    const db = openDb(':memory:');
    const m = getMachine(db); // 6 ripiani × 8 colonne
    const c = createContest(db, { name: 'Casuale', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 96 }, 'test', T0);
    db.prepare('INSERT INTO stock_loads (contest_id, at, kind, quantity) VALUES (?, ?, ?, ?)').run(c.id, '2027-01-04 07:00:00', 'load', m.summary.capacity);
    const seq = [];
    for (let i = 0; i < 96; i++) {
      const s = pickSlot(db, c.id);
      seq.push(s);
      db.prepare("INSERT INTO plays (contest_id, played_at, result, delivery, slot_code) VALUES (?, '2027-01-05 10:00:00', 'win', 'delivered', ?)").run(c.id, s.code);
      db.prepare('UPDATE machine_slots SET last_vend_at = ?, vend_seq = (SELECT COALESCE(MAX(vend_seq), 0) + 1 FROM machine_slots) WHERE id = ?').run('2027-01-05 10:00:00', s.id);
      // Uniformità: in ogni momento le piste differiscono al massimo di un pezzo.
      const st = slotStock(db, c.id).slots.filter((x) => x.used).map((x) => x.stock);
      assert.ok(Math.max(...st) - Math.min(...st) <= 1, `giro ${i}: ${Math.min(...st)}..${Math.max(...st)}`);
    }
    // Ogni pista usata esattamente 2 volte.
    const uses = new Map();
    for (const s of seq) uses.set(s.code, (uses.get(s.code) ?? 0) + 1);
    assert.equal(uses.size, 48);
    assert.ok([...uses.values()].every((n) => n === 2));
    // Piste vicine all'ultima erogata evitate: ammesse solo quando a fine giro restano poche piste
    // con più pezzi e sono tutte vicine (l'uniformità ha la precedenza). Mai due piste di fila in ordine.
    let near = 0;
    let steps = 0;
    for (let i = 1; i < seq.length; i++) {
      const a = seq[i - 1];
      const b = seq[i];
      if (Math.abs(a.row_idx - b.row_idx) <= 1 && Math.abs(a.col_idx - b.col_idx) <= 1) near++;
      if (Number(b.code) === Number(a.code) + 1) steps++;
      if (i > 1) assert.ok(!(Number(b.code) === Number(a.code) + 1 && Number(a.code) === Number(seq[i - 2].code) + 1), `sequenza ${seq[i - 2].code} ${a.code} ${b.code}`);
    }
    assert.ok(near <= 3, `piste vicine di seguito: ${near}`);
    assert.ok(steps <= 3, `piste successive: ${steps}`);
    sequences.push(seq.map((s) => s.code).join(','));
  }
  // Due concorsi non seguono lo stesso ordine (casuale, non deterministico).
  assert.notEqual(sequences[0], sequences[1]);
});
