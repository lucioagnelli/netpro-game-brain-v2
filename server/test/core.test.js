import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db.js';
import { apportion, drawSeconds, buildDays, allocateDays, generatePlan, getPlan, resetPlan, savePlanSettings, listMoments } from '../src/services/plan.js';
import { createContest, updateContest, saveSchedule, getSchedule, contestStatus, DEFAULT_HOURS } from '../src/services/contests.js';
import { isWeakCode, drawCodes, generateBatch, voidBatch, exportCodes, deleteBatch } from '../src/services/codes.js';
import { play, checkNow, setDelivery, listPlays } from '../src/services/plays.js';
import { contestStats } from '../src/services/stats.js';
import { getMachine, updateMachine, updateSlots } from '../src/services/machine.js';
import { timeToSec, isoWeekday, addDays, isDate } from '../src/time.js';

const T0 = '2027-01-01 08:00:00';
const base = { name: 'Natale', venue: 'Centro Le Piazze', city: 'Padova', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 100 };
const fresh = () => openDb(':memory:');

test('date e orari', () => {
  assert.equal(isoWeekday('2027-01-04'), 1); // lunedì
  assert.equal(isoWeekday('2027-01-10'), 7);
  assert.equal(addDays('2027-03-27', 2), '2027-03-29'); // passaggio ora legale
  assert.equal(timeToSec('21:30'), 77400);
  assert.ok(isDate('2028-02-29') && !isDate('2027-02-29'));
});

test('apportion: somma esatta e proporzionale', () => {
  assert.deepEqual(apportion(10, [1, 1, 1]), [4, 3, 3]);
  assert.deepEqual(apportion(7, [0, 2, 0, 1]), [0, 5, 0, 2]);
  assert.equal(apportion(1000, [3, 7, 11, 13]).reduce((a, b) => a + b), 1000);
  assert.deepEqual(apportion(5, [0, 0]), [0, 0]);
});

test('drawSeconds stratificato: un secondo per fascia, distinti e ordinati', () => {
  const s = drawSeconds(100, 32400, 75600, 'stratified');
  assert.equal(s.length, 100);
  assert.equal(new Set(s).size, 100);
  const span = (75600 - 32400) / 100;
  s.forEach((v, i) => assert.ok(v >= 32400 + Math.floor(i * span) && v < 32400 + Math.floor((i + 1) * span)));
  const u = drawSeconds(50, 0, 60, 'uniform');
  assert.equal(new Set(u).size, 50);
  assert.throws(() => drawSeconds(10, 0, 5, 'stratified'), /insufficiente/);
});

test('concorsi: validazione e divieto di sovrapposizione', () => {
  const db = fresh();
  const c = createContest(db, base, 'test', T0);
  assert.match(c.code, /^NPGB-2027-[A-Z0-9]{5}$/);
  assert.equal(c.status, 'draft');
  assert.throws(() => createContest(db, { ...base, start_date: '2027-01-10', end_date: '2027-01-12' }, 'test', T0), /contemporanei/);
  const c2 = createContest(db, { ...base, code: 'gen-2', start_date: '2027-01-11', end_date: '2027-01-20' }, 'test', T0);
  assert.equal(c2.code, 'GEN-2');
  assert.throws(() => updateContest(db, c2.id, { start_date: '2027-01-09' }, 'test', T0), /contemporanei/);
  assert.throws(() => createContest(db, { ...base, start_date: '2027-02-05', end_date: '2027-02-01' }, 'test', T0), /precedente/);
  assert.throws(() => createContest(db, { ...base, venue: '', start_date: '2027-03-01', end_date: '2027-03-02' }, 'test', T0), /centro commerciale/);
});

test('calendario: orari settimanali, eccezioni e giorni passati', () => {
  const db = fresh();
  const c = createContest(db, base, 'test', T0);
  saveSchedule(
    db,
    c.id,
    {
      weekly: DEFAULT_HOURS.map((h) => (h.weekday === 7 ? { ...h, closed: true } : h)),
      exceptions: [
        { date: '2027-01-06', closed: true, note: 'Epifania' },
        { date: '2027-01-08', closed: false, open_time: '09:00', close_time: '23:00', note: 'Apertura serale' },
      ],
    },
    'test',
    T0,
  );
  const days = buildDays(c, getSchedule(db, c.id), T0);
  assert.equal(days.length, 7);
  assert.equal(days.find((d) => d.date === '2027-01-06').closed, true);
  assert.equal(days.find((d) => d.date === '2027-01-10').closed, true); // domenica
  assert.equal(days.find((d) => d.date === '2027-01-08').seconds, 14 * 3600);
  // A metà del 5 gennaio: il 4 è passato, il 5 parte da adesso + 1 minuto.
  const mid = buildDays(c, getSchedule(db, c.id), '2027-01-05 15:00:00');
  assert.equal(mid[0].available, 0);
  assert.equal(mid[1].available, 21 * 3600 - (15 * 3600 + 60));
  const alloc = allocateDays(days, 100, 'equal');
  assert.deepEqual(alloc.map((n) => n > 0), [true, true, false, true, true, true, false]);
  assert.equal(alloc.reduce((a, b) => a + b), 100);
});

test('piano vincite: generazione, distribuzione per giorno, blocchi e annullamento', () => {
  const db = fresh();
  const c = createContest(db, base, 'test', T0);
  const p = generatePlan(db, c.id, 'test', T0);
  assert.equal(p.summary.moments, 100);
  // Ore: lun-sab 12h, dom 10h -> ripartizione proporzionale.
  const perDay = p.days.map((d) => d.prizes);
  assert.equal(perDay.reduce((a, b) => a + b), 100);
  assert.ok(perDay[6] < perDay[0]);
  const all = listMoments(db, c.id, { pageSize: 500 }, T0).rows;
  for (const m of all) {
    const h = timeToSec(m.win_at.slice(11));
    const sunday = m.win_at.startsWith('2027-01-10');
    assert.ok(h >= (sunday ? 36000 : 32400) && h < (sunday ? 72000 : 75600), m.win_at);
  }
  assert.throws(() => updateContest(db, c.id, { total_prizes: 120 }, 'test', T0), /annullare il piano/);
  assert.throws(() => saveSchedule(db, c.id, getSchedule(db, c.id), 'test', T0), /annullare il piano/);
  assert.throws(() => generatePlan(db, c.id, 'test', T0), /già stato generato/);
  assert.equal(contestStatus(getPlan(db, c.id, T0).contest, T0), 'scheduled');
  resetPlan(db, c.id, 'test', T0);
  assert.equal(getPlan(db, c.id, T0).summary.moments, 0);
});

test('piano manuale: la somma deve tornare', () => {
  const db = fresh();
  const c = createContest(db, { ...base, total_prizes: 10 }, 'test', T0);
  savePlanSettings(db, c.id, { day_mode: 'manual', days: { '2027-01-04': 3, '2027-01-09': 5 } }, 'test', T0);
  assert.throws(() => generatePlan(db, c.id, 'test', T0), /somma/);
  savePlanSettings(db, c.id, { day_mode: 'manual', days: { '2027-01-04': 5, '2027-01-09': 5 } }, 'test', T0);
  const p = generatePlan(db, c.id, 'test', T0);
  assert.deepEqual(p.days.filter((d) => d.prizes).map((d) => [d.date, d.prizes]), [['2027-01-04', 5], ['2027-01-09', 5]]);
});

test('codici: 6 cifre, univoci, niente codici deboli, zeri iniziali', () => {
  assert.ok(isWeakCode('111111') && isWeakCode('123456') && isWeakCode('987654') && isWeakCode('121212') && isWeakCode('456456'));
  assert.ok(!isWeakCode('120934'));
  let i = 0;
  const seq = [5, 5, 42, 111111, 123456, 7, 9]; // duplicati e deboli vengono scartati
  const codes = drawCodes(3, new Set(['000007']), () => seq[i++]);
  assert.deepEqual(codes, ['000005', '000042', '000009']);
  const db = fresh();
  const c = createContest(db, base, 'test', T0);
  const b = generateBatch(db, c.id, { quantity: 5000 }, 'test', T0);
  assert.equal(b.label, 'Lotto 1');
  const all = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  assert.equal(new Set(all).size, 5000);
  assert.ok(all.every((x) => /^\d{6}$/.test(x) && !isWeakCode(x)));
  const { rows } = exportCodes(db, c.id, b.id, 'test', T0);
  assert.equal(rows.length, 5000);
  assert.throws(() => deleteBatch(db, c.id, b.id, 'test', T0), /esportato/);
});

function setupRunning(total = 3) {
  const db = fresh();
  const c = createContest(db, { ...base, total_prizes: total }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 50 }, 'test', T0);
  const codes = db.prepare('SELECT code FROM codes ORDER BY id').all().map((r) => r.code);
  const moments = db.prepare('SELECT win_at FROM winning_moments ORDER BY win_at').all().map((r) => r.win_at);
  return { db, c, codes, moments };
}

test('giocata: vince il primo dopo l\'ora vincente, codice monouso', () => {
  const { db, c, codes, moments } = setupRunning(3);
  const before = '2027-01-04 00:00:01';
  assert.equal(play(db, { code: codes[0] }, before).result, 'lose'); // prima dell'apertura: nessun momento scaduto
  assert.equal(play(db, { code: codes[0] }, before).reason, 'CODE_USED');
  assert.equal(play(db, { code: '12345' }, before).reason, 'CODE_FORMAT');
  assert.equal(play(db, { code: '999999' }, before).reason, 'CODE_INVALID');
  // Un secondo prima del primo momento: perde. Esattamente all'ora vincente: vince.
  const t1 = moments[0];
  const sec = (s, d) => `${s.slice(0, 11)}${new Date(Date.parse(`1970-01-01T${s.slice(11)}Z`) + d * 1000).toISOString().slice(11, 19)}`;
  assert.equal(checkNow(db, c.id, sec(t1, -1)).wouldWin, false);
  assert.equal(play(db, { code: codes[1] }, sec(t1, -1)).result, 'lose');
  const w = play(db, { code: codes[2] }, t1);
  assert.equal(w.result, 'win');
  assert.equal(w.winAt, t1);
  assert.equal(play(db, { code: codes[3] }, t1).result, 'lose'); // momento già vinto
  // Rollover: due momenti scaduti senza giocate vengono assegnati alle giocate successive.
  const late = '2027-01-10 19:59:00';
  assert.equal(play(db, { code: codes[4] }, late).result, 'win');
  assert.equal(play(db, { code: codes[5] }, late).result, 'win');
  assert.equal(play(db, { code: codes[6] }, late).result, 'lose');
  const s = contestStats(db, c.id, late);
  assert.equal(s.totals.wins, 3);
  assert.equal(s.totals.rejected, 3);
  assert.equal(s.plan.remaining, 0);
  assert.equal(listPlays(db, c.id, { result: 'win' }).total, 3);
  setDelivery(db, w.playId, { status: 'delivered', slot: '11' }, 'test', t1);
  assert.equal(contestStats(db, c.id, late).totals.delivered, 1);
  assert.throws(() => resetPlan(db, c.id, 'test', late), /già stati vinti/);
});

test('giocata: rollover same_day fa decadere i momenti dei giorni precedenti', () => {
  const db = fresh();
  const c = createContest(db, { ...base, total_prizes: 2 }, 'test', T0);
  savePlanSettings(db, c.id, { day_mode: 'manual', rollover: 'same_day', days: { '2027-01-04': 1, '2027-01-05': 1 } }, 'test', T0);
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 5 }, 'test', T0);
  const codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  assert.equal(play(db, { code: codes[0] }, '2027-01-05 08:00:00').result, 'lose'); // il momento del 4 è decaduto
  assert.equal(play(db, { code: codes[1] }, '2027-01-05 21:30:00').result, 'win');
  assert.equal(getPlan(db, c.id, '2027-01-05 22:00:00').summary.expired, 1);
});

test('codici annullati e concorso non attivo', () => {
  const { db, c, codes } = setupRunning(1);
  const batch = db.prepare('SELECT id FROM code_batches').get().id;
  assert.throws(() => play(db, { code: codes[0] }, '2026-12-31 10:00:00'), /Nessun concorso/);
  voidBatch(db, c.id, batch, 'test', T0);
  assert.equal(play(db, { code: codes[0] }, '2027-01-04 10:00:00').reason, 'CODE_VOID');
});

test('macchina: griglia, numerazione e capienza per pista', () => {
  const db = fresh();
  const m = getMachine(db);
  assert.equal(m.slots.length, 48);
  assert.equal(m.slots[0].code, '11');
  assert.equal(m.summary.capacity, 480);
  const first = m.slots[0];
  const second = m.slots[1];
  // Scambio dei codici tra due piste e capienze diverse per molla.
  const u = updateSlots(db, [
    { id: first.id, code: second.code, capacity: 6, spring: 'passo largo' },
    { id: second.id, code: first.code, enabled: false },
  ], 'test', T0);
  assert.equal(u.slots[0].code, '12');
  assert.equal(u.summary.capacity, 480 - 10 + 6 - 10);
  assert.throws(() => updateSlots(db, [{ id: first.id, code: '13' }], 'test', T0), /due piste/);
  const r = updateMachine(db, { ...m, rows: 5, cols: 10, numbering: 'sequential' }, 'test', T0);
  assert.equal(r.slots.length, 50);
  assert.equal(r.slots[49].code, '50');
  assert.equal(r.slots[0].capacity, 6); // posizione mantenuta
  assert.throws(() => updateMachine(db, { ...m, cols: 10, numbering: 'rowcol' }, 'test', T0), /al massimo 9/);
});

// ---------- Refill ----------
import { simulateRefills, getRefill, saveRefillSettings, addStockLoad } from '../src/services/refill.js';

const times = (n) => Array.from({ length: n }, (_, i) => `2027-01-04 ${String(9 + Math.floor(i / 60)).padStart(2, '0')}:${String(i % 60).padStart(2, '0')}:00`);

test('simulazione refill a macchina vuota', () => {
  const ev = times(25);
  const r = simulateRefills({ events: ev, stock: 10, capacity: 10, threshold: 0, startAt: '2027-01-04 08:00:00' });
  assert.deepEqual(r.visits.map((v) => [v.trigger_at, v.deadline_at, v.stock_before, v.quantity]), [
    [ev[9], ev[10], 0, 10], // al 10° premio la macchina è vuota: refill prima dell'11°
    [ev[19], ev[20], 0, 5], // ne restano 5 da erogare: si caricano solo 5 pezzi
  ]);
  assert.equal(r.shortage, 0);
  assert.equal(r.finalStock, 0);
});

test('simulazione refill sotto soglia', () => {
  const ev = times(25);
  const r = simulateRefills({ events: ev, stock: 10, capacity: 10, threshold: 3, startAt: '2027-01-04 08:00:00' });
  // Dopo il 7° premio restano 3 pezzi: refill di 7, entro il 10° premio (quello che troverebbe la macchina vuota).
  assert.deepEqual(r.visits[0], { n: 1, trigger_at: ev[6], deadline_at: ev[10], urgent: false, stock_before: 3, quantity: 7, stock_after: 10, remaining_after: 8 });
  assert.equal(r.visits.length, 3);
  assert.equal(r.visits.at(-1).quantity, 1); // non si caricano più pezzi di quelli ancora da erogare
  assert.equal(r.shortage, 0);
  // Scorta già sotto soglia all'inizio: refill subito.
  const now = simulateRefills({ events: ev.slice(0, 5), stock: 0, capacity: 10, threshold: 0, startAt: '2027-01-04 08:00:00' });
  assert.equal(now.visits[0].trigger_at, '2027-01-04 08:00:00');
  assert.equal(now.visits[0].urgent, true);
});

test('previsione refill del concorso: carico iniziale, piano, soglia per pista e carichi reali', () => {
  const db = fresh();
  const m = getMachine(db);
  updateMachine(db, { ...m, rows: 2, cols: 5 }, 'test', T0); // 10 piste da 10 = 100 pezzi
  const c = createContest(db, { ...base, total_prizes: 250 }, 'test', T0);
  let r = getRefill(db, c.id, T0);
  assert.equal(r.basis, 'estimate');
  assert.equal(r.machine.capacity, 100);
  assert.deepEqual(r.initial_load, { quantity: 100, before: '2027-01-04' });
  assert.equal(r.refill_count, 2);
  assert.equal(r.min_refills, 2);
  assert.deepEqual(r.visits.map((v) => v.quantity), [100, 50]);
  // Soglia: 2 pezzi per pista = 20 pezzi nella macchina.
  r = saveRefillSettings(db, c.id, { refill_mode: 'threshold', refill_threshold: 2, refill_unit: 'slot' }, 'test', T0);
  assert.equal(r.threshold_pieces, 20);
  assert.equal(r.visits[0].stock_before, 20);
  assert.equal(r.visits[0].quantity, 80);
  assert.throws(() => saveRefillSettings(db, c.id, { refill_mode: 'threshold', refill_threshold: 10, refill_unit: 'slot' }, 'test', T0), /inferiore/);
  // Piano generato e carichi reali registrati: la previsione parte dalla scorta effettiva.
  generatePlan(db, c.id, 'test', T0);
  generateBatch(db, c.id, { quantity: 50 }, 'test', T0);
  assert.throws(() => addStockLoad(db, c.id, { kind: 'load', quantity: 120 }, 'test', T0), /capienza/);
  r = addStockLoad(db, c.id, { kind: 'load', quantity: 100 }, 'test', T0);
  assert.equal(r.basis, 'plan');
  assert.equal(r.stock, 100);
  const codes = db.prepare('SELECT code FROM codes').all().map((x) => x.code);
  const late = '2027-01-04 20:59:00';
  for (const code of codes.slice(0, 40)) play(db, { code }, late);
  r = getRefill(db, c.id, late);
  assert.ok(r.dispensed > 0);
  assert.equal(r.stock, 100 - r.dispensed);
  assert.equal(r.to_dispense, 250 - r.dispensed);
  assert.equal(r.suggested_load, Math.min(100, r.to_dispense) - r.stock);
});

test('refill: registrazione iniziata a concorso avviato e refill urgente', () => {
  const { db, c, codes } = setupRunning(20);
  const t = '2027-01-10 19:59:00'; // tutti i momenti sono scaduti
  for (const code of codes.slice(0, 12)) play(db, { code }, t);
  let r = getRefill(db, c.id, t);
  assert.equal(r.dispensed, 12);
  assert.equal(r.tracked, false);
  // Primo carico registrato a metà concorso: contano solo le erogazioni successive.
  r = addStockLoad(db, c.id, { kind: 'load', quantity: 5 }, 'test', '2027-01-10 19:59:30');
  assert.equal(r.stock, 5);
  assert.equal(r.next_visit.urgent, false); // 5 pezzi bastano fino a quando non si svuota
  for (const code of codes.slice(12, 17)) play(db, { code }, '2027-01-10 19:59:40');
  r = getRefill(db, c.id, '2027-01-10 19:59:50');
  assert.equal(r.stock, 0);
  assert.equal(r.next_visit.urgent, true); // vuota adesso, con 3 premi ancora in palio
  assert.equal(r.next_visit.quantity, 3);
});
