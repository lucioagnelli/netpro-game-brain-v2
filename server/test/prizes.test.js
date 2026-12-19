import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { getMachine, updateComm } from '../src/services/machine.js';
import { createContest, updateContest, getContest } from '../src/services/contests.js';
import { generatePlan, getPlan, interleavePrizes, resetPlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { play } from '../src/services/plays.js';
import { getPrizes, setPrizeMode, createPrize, updatePrize, deletePrize, assignSlots } from '../src/services/prizes.js';
import { getRefill, addStockLoad } from '../src/services/refill.js';
import { simulatedAdimac } from '../src/machine/transports.js';
import { MachineController, pickSlot } from '../src/machine/controller.js';

const T0 = '2027-01-01 08:00:00';
const LATE = '2027-01-10 19:59:00';

/** Concorso con due premi: A (30 pezzi) sul ripiano 1, B (10 pezzi) sul ripiano 2. */
function setup({ qa = 30, qb = 10 } = {}) {
  const db = openDb(':memory:');
  const m = getMachine(db); // 6 ripiani × 8 piste, capienza 10
  const c = createContest(db, { name: 'Multi', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 1 }, 'test', T0);
  setPrizeMode(db, c.id, 'multi', 'test', T0);
  createPrize(db, c.id, { name: 'Buono 10€', quantity: qa }, 'test', T0);
  let info = createPrize(db, c.id, { name: 'Buono 20€', quantity: qb }, 'test', T0);
  const [a, b] = info.prizes;
  assignSlots(db, c.id, { prizeId: a.id, slotIds: m.slots.filter((s) => s.row_idx === 1).map((s) => s.id) }, 'test', T0);
  info = assignSlots(db, c.id, { prizeId: b.id, slotIds: m.slots.filter((s) => s.row_idx === 2).map((s) => s.id) }, 'test', T0);
  return { db, c, a, b, m, info };
}

test('sequenza dei premi: quantità esatte e ogni premio distribuito su tutta la sequenza', () => {
  const seq = interleavePrizes([
    { id: 1, quantity: 300 },
    { id: 2, quantity: 40 },
    { id: 3, quantity: 8 },
  ]);
  assert.equal(seq.length, 348);
  for (const [id, q] of [[1, 300], [2, 40], [3, 8]]) {
    assert.equal(seq.filter((x) => x === id).length, q);
    // In ogni quarto della sequenza cade circa un quarto dei pezzi di ogni premio.
    for (let k = 0; k < 4; k++) {
      const part = seq.slice(Math.floor((k * seq.length) / 4), Math.floor(((k + 1) * seq.length) / 4));
      const n = part.filter((x) => x === id).length;
      assert.ok(Math.abs(n - q / 4) <= Math.max(2, q * 0.05), `premio ${id}, quarto ${k}: ${n} su ${q}`);
    }
  }
});

test('premi diversi per pista: totale = somma, piste esclusive, controlli prima della generazione', () => {
  const { db, c, a, b, m, info } = setup();
  assert.equal(info.total, 40);
  assert.equal(getContest(db, c.id, T0).total_prizes, 40);
  assert.equal(info.prizes[0].capacity, 80);
  assert.deepEqual(info.prizes[1].slot_codes, ['21', '22', '23', '24', '25', '26', '27', '28']);
  // Il totale del concorso non si modifica a mano in questa modalità.
  updateContest(db, c.id, { total_prizes: 999 }, 'test', T0);
  assert.equal(getContest(db, c.id, T0).total_prizes, 40);
  // Spostare una pista da A a B la toglie da A.
  const s11 = m.slots.find((s) => s.code === '11');
  const moved = assignSlots(db, c.id, { prizeId: b.id, slotIds: [s11.id] }, 'test', T0);
  assert.equal(moved.prizes[0].slot_codes.includes('11'), false);
  assert.equal(moved.prizes[1].slot_codes.includes('11'), true);
  // Un premio senza piste blocca la generazione.
  const third = createPrize(db, c.id, { name: 'Cuffie', quantity: 2 }, 'test', T0);
  assert.match(third.problems.join(), /Cuffie: nessuna pista attiva/);
  assert.throws(() => generatePlan(db, c.id, 'test', T0), /Cuffie: nessuna pista attiva/);
  deletePrize(db, c.id, third.prizes[2].id, 'test', T0);
  assert.equal(getContest(db, c.id, T0).total_prizes, 40);
  void a;
});

test('piano: ogni momento ha il suo premio, blocchi dopo la generazione', () => {
  const { db, c, a, b, m } = setup();
  const plan = generatePlan(db, c.id, 'test', T0);
  assert.deepEqual(
    plan.prizes.map((p) => [p.name, p.moments]),
    [['Buono 10€', 30], ['Buono 20€', 10]],
  );
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM winning_moments WHERE prize_id IS NULL').get().n, 0);
  // Il premio raro è distribuito su tutto il periodo, non concentrato.
  const daysB = db.prepare('SELECT COUNT(DISTINCT substr(win_at,1,10)) AS n FROM winning_moments WHERE prize_id = ?').get(b.id).n;
  assert.ok(daysB >= 5, `Buono 20€ in ${daysB} giorni`);
  assert.throws(() => updatePrize(db, c.id, a.id, { quantity: 31 }, 'test', T0), /annullare il piano/);
  assert.throws(() => createPrize(db, c.id, { name: 'X', quantity: 1 }, 'test', T0), /annullare il piano/);
  assert.throws(() => setPrizeMode(db, c.id, 'single', 'test', T0), /annullare il piano/);
  // Il nome si può correggere e le piste si possono riassegnare (es. pista guasta).
  updatePrize(db, c.id, a.id, { name: 'Buono da 10€' }, 'test', T0);
  assignSlots(db, c.id, { prizeId: a.id, slotIds: [m.slots.find((s) => s.code === '31').id] }, 'test', T0);
  assert.equal(getPlan(db, c.id, T0).prizes[0].name, 'Buono da 10€');
  resetPlan(db, c.id, 'test', T0);
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM winning_moments').get().n, 0);
});

test('giocata vincente: nome del premio e erogazione omogenea dalle sue piste', async () => {
  const { db, c, a, b } = setup({ qa: 24, qb: 16 });
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 60 }, 'test', T0);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', T0);
  const ctl = new MachineController({ db, now: () => LATE, factories: { simAdimac: () => simulatedAdimac({ vendMs: 1 }) } });
  await ctl.start();
  const codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  const byPrize = { [a.id]: [], [b.id]: [] };
  for (const code of codes.slice(0, 40)) {
    const r = play(db, { code }, LATE);
    assert.equal(r.result, 'win');
    assert.equal(r.prizeMode, 'multi');
    assert.ok(['Buono 10€', 'Buono 20€'].includes(r.prize.name));
    const d = await ctl.deliverWin(r.playId);
    assert.equal(d.status, 'delivered');
    byPrize[r.prize.id].push(d.slot);
  }
  assert.equal(byPrize[a.id].length, 24);
  assert.equal(byPrize[b.id].length, 16);
  assert.ok(byPrize[a.id].every((s) => s.startsWith('1')), 'Buono 10€ solo dal ripiano 1');
  assert.ok(byPrize[b.id].every((s) => s.startsWith('2')), 'Buono 20€ solo dal ripiano 2');
  // Omogeneità: su 8 piste, 24 pezzi = 3 per pista, 16 pezzi = 2 per pista.
  const counts = (list) => Object.values(list.reduce((acc, s) => ({ ...acc, [s]: (acc[s] ?? 0) + 1 }), {}));
  assert.deepEqual([...new Set(counts(byPrize[a.id]))], [3]);
  assert.deepEqual([...new Set(counts(byPrize[b.id]))], [2]);
  // Codice bruciato: non si riusa.
  assert.equal(play(db, { code: codes[0] }, LATE).reason, 'CODE_USED');
  await ctl.stop();
});

test('pista di un premio esaurita o disattivata: si usano solo le altre piste dello stesso premio', () => {
  const { db, c, b } = setup();
  generatePlan(db, c.id, 'test', T0);
  db.prepare("UPDATE machine_slots SET enabled = 0 WHERE row_idx = 2 AND col_idx > 1").run();
  assert.equal(pickSlot(db, c.id, b.id).code, '21');
  db.prepare("UPDATE machine_slots SET enabled = 0 WHERE code = '21'").run();
  assert.equal(pickSlot(db, c.id, b.id), null);
});

test('refill per premio: capienza e scorta di ogni premio, carichi per premio', () => {
  const { db, c, a, b } = setup({ qa: 200, qb: 10 });
  generatePlan(db, c.id, 'test', T0);
  const r = getRefill(db, c.id, T0);
  assert.equal(r.prize_mode, 'multi');
  assert.equal(r.groups.length, 2);
  const ga = r.groups.find((g) => g.prize.id === a.id);
  const gb = r.groups.find((g) => g.prize.id === b.id);
  assert.equal(ga.capacity, 80);
  assert.equal(ga.initial_load.quantity, 80);
  assert.equal(ga.refill_count, 2); // 200 pezzi in piste da 80: carico iniziale + 2 refill
  assert.equal(gb.initial_load.quantity, 10);
  assert.equal(gb.refill_count, 0);
  assert.ok(r.visits.every((v) => v.prize === 'Buono 10€'));
  assert.throws(() => addStockLoad(db, c.id, { kind: 'load', quantity: 10 }, 'test', T0), /Indicare il premio/);
  assert.throws(() => addStockLoad(db, c.id, { kind: 'load', quantity: 81, prize_id: a.id }, 'test', T0), /oltre la capienza di 80/);
  const after = addStockLoad(db, c.id, { kind: 'load', quantity: 80, prize_id: a.id }, 'test', T0);
  assert.equal(after.groups.find((g) => g.prize.id === a.id).stock, 80);
  assert.equal(after.loads[0].prize, 'Buono 10€');
});

test('premio unico: nessun tipo di premio, tutte le piste attive', () => {
  const db = openDb(':memory:');
  getMachine(db);
  const c = createContest(db, { name: 'Unico', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 5 }, 'test', T0);
  const info = getPrizes(db, c.id, T0);
  assert.equal(info.mode, 'single');
  assert.equal(info.total, 5);
  assert.throws(() => createPrize(db, c.id, { name: 'X', quantity: 1 }, 'test', T0), /premi diversi per pista/);
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 5 }, 'test', T0);
  const code = db.prepare('SELECT code FROM codes LIMIT 1').get().code;
  const r = play(db, { code }, LATE);
  assert.equal(r.result, 'win');
  assert.equal(r.prize, null);
  assert.equal(r.prizeMode, 'single');
});
