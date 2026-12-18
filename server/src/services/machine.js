import { tx, logEvent } from '../db.js';
import { AppError, toInt, str } from '../errors.js';

export const BAUD_RATES = [1200, 2400, 4800, 9600, 19200, 38400, 57600, 115200];

/** Codice selezione di una pista: Riga+Colonna (11, 12 ... 68) oppure numero progressivo. */
export function slotCode(numbering, row, col, cols) {
  return numbering === 'sequential' ? String((row - 1) * cols + col) : `${row}${col}`;
}

export function getMachine(db) {
  const machine = db.prepare('SELECT * FROM machine WHERE id = 1').get();
  const slots = db.prepare('SELECT * FROM machine_slots ORDER BY row_idx, col_idx').all();
  if (slots.length === 0) {
    rebuildSlots(db, machine, machine);
    return getMachine(db);
  }
  const enabled = slots.filter((s) => s.enabled);
  return {
    ...machine,
    arduino_enabled: !!machine.arduino_enabled,
    led_fx: !!machine.led_fx,
    slots: slots.map((s) => ({ ...s, enabled: !!s.enabled })),
    summary: {
      slots: slots.length,
      enabled: enabled.length,
      capacity: enabled.reduce((a, s) => a + s.capacity, 0),
    },
  };
}

/** Ricrea la griglia delle piste mantenendo capienza/molla/stato delle posizioni che restano. */
function rebuildSlots(db, prev, next) {
  const old = new Map(
    db.prepare('SELECT * FROM machine_slots').all().map((s) => [`${s.row_idx}-${s.col_idx}`, s]),
  );
  db.prepare('DELETE FROM machine_slots').run();
  const ins = db.prepare(
    'INSERT INTO machine_slots (row_idx, col_idx, code, capacity, spring, enabled) VALUES (?, ?, ?, ?, ?, ?)',
  );
  const renumber = prev.numbering !== next.numbering || prev.cols !== next.cols;
  for (let r = 1; r <= next.rows; r++) {
    for (let c = 1; c <= next.cols; c++) {
      const o = old.get(`${r}-${c}`);
      const code = o && !renumber ? o.code : slotCode(next.numbering, r, c, next.cols);
      ins.run(r, c, code, o ? o.capacity : next.default_capacity, o ? o.spring : '', o ? o.enabled : 1);
    }
  }
}

export function updateMachine(db, input, actor, now) {
  const prev = db.prepare('SELECT * FROM machine WHERE id = 1').get();
  const m = {
    name: str(input.name, 80) || 'Vending machine',
    serial_number: str(input.serial_number, 60),
    model: str(input.model, 80),
    rows: toInt(input.rows, { min: 1, max: 20, field: 'Ripiani' }),
    cols: toInt(input.cols, { min: 1, max: 20, field: 'Piste per ripiano' }),
    numbering: input.numbering === 'sequential' ? 'sequential' : 'rowcol',
    default_capacity: toInt(input.default_capacity, { min: 0, max: 999, field: 'Capienza predefinita' }),
    serial_port: str(input.serial_port, 120),
    baud_rate: toInt(input.baud_rate, { field: 'Baud rate' }),
    data_bits: toInt(input.data_bits, { min: 5, max: 8, field: 'Data bits' }),
    parity: ['none', 'even', 'odd'].includes(input.parity) ? input.parity : 'none',
    stop_bits: toInt(input.stop_bits, { min: 1, max: 2, field: 'Stop bits' }),
    notes: str(input.notes, 2000),
  };
  if (!BAUD_RATES.includes(m.baud_rate)) throw new AppError('Baud rate non supportato');
  if (m.numbering === 'rowcol' && m.cols > 9) {
    throw new AppError('Con la numerazione Riga+Colonna le piste per ripiano possono essere al massimo 9');
  }
  tx(db, () => {
    db.prepare(
      `UPDATE machine SET name=:name, serial_number=:serial_number, model=:model, rows=:rows, cols=:cols,
        numbering=:numbering, default_capacity=:default_capacity, serial_port=:serial_port, baud_rate=:baud_rate,
        data_bits=:data_bits, parity=:parity, stop_bits=:stop_bits, notes=:notes, updated_at=:now WHERE id = 1`,
    ).run({ ...m, now });
    if (prev.rows !== m.rows || prev.cols !== m.cols || prev.numbering !== m.numbering) rebuildSlots(db, prev, m);
    logEvent(db, { type: 'machine.updated', actor, message: `Configurazione macchina aggiornata (${m.rows}×${m.cols})` }, now);
  });
  return getMachine(db);
}

/** Aggiornamento in blocco delle piste: [{id, code, capacity, spring, enabled}]. */
export function updateSlots(db, list, actor, now) {
  if (!Array.isArray(list) || list.length === 0) throw new AppError('Nessuna pista da aggiornare');
  const current = new Map(db.prepare('SELECT * FROM machine_slots').all().map((s) => [s.id, s]));
  const merged = new Map(current);
  for (const item of list) {
    const s = current.get(Number(item.id));
    if (!s) throw new AppError(`Pista ${item.id} inesistente`);
    const label = `Pista ${s.code}`;
    const code = item.code === undefined ? s.code : str(item.code, 6);
    if (!/^\d{1,6}$/.test(code)) throw new AppError(`${label}: il codice selezione deve essere numerico`);
    merged.set(s.id, {
      ...s,
      code,
      capacity: item.capacity === undefined ? s.capacity : toInt(item.capacity, { min: 0, max: 999, field: `${label}, capienza` }),
      spring: item.spring === undefined ? s.spring : str(item.spring, 40),
      enabled: item.enabled === undefined ? s.enabled : item.enabled ? 1 : 0,
    });
  }
  const seen = new Map();
  for (const s of merged.values()) {
    if (seen.has(s.code)) throw new AppError(`Codice selezione ${s.code} usato da due piste`);
    seen.set(s.code, s.id);
  }
  tx(db, () => {
    // Doppio passaggio per poter scambiare i codici tra due piste senza violare UNIQUE.
    const tmp = db.prepare('UPDATE machine_slots SET code = ? WHERE id = ?');
    for (const item of list) tmp.run(`~${item.id}`, Number(item.id));
    const upd = db.prepare('UPDATE machine_slots SET code=?, capacity=?, spring=?, enabled=? WHERE id=?');
    for (const item of list) {
      const s = merged.get(Number(item.id));
      upd.run(s.code, s.capacity, s.spring, s.enabled, s.id);
    }
    logEvent(db, { type: 'machine.slots', actor, message: `Aggiornate ${list.length} piste` }, now);
  });
  return getMachine(db);
}

/** Impostazioni di comunicazione: driver, conferma di erogazione, Arduino. */
export function updateComm(db, input, actor, now) {
  const driver = ['none', 'simulator', 'serial'].includes(input.driver) ? input.driver : 'none';
  const c = {
    driver,
    ack_mode: ['none', 'log', 'required'].includes(input.ack_mode) ? input.ack_mode : 'log',
    ack_timeout_ms: toInt(input.ack_timeout_ms, { min: 200, max: 60000, field: 'Attesa conferma (ms)' }),
    arduino_enabled: input.arduino_enabled ? 1 : 0,
    arduino_port: str(input.arduino_port, 120) || '/dev/ttyACM0',
    arduino_baud: toInt(input.arduino_baud, { field: 'Baud rate Arduino' }),
    led_fx: input.led_fx ? 1 : 0,
    led_timeout_ms: toInt(input.led_timeout_ms, { min: 500, max: 120000, field: 'Attesa effetto LED (ms)' }),
  };
  if (!BAUD_RATES.includes(c.arduino_baud)) throw new AppError('Baud rate Arduino non supportato');
  if (driver !== 'none') {
    const bad = db.prepare("SELECT code FROM machine_slots WHERE enabled = 1 AND (length(code) > 2 OR code GLOB '*[^0-9]*')").all();
    if (bad.length) throw new AppError(`La Adimac accetta selezioni da 0 a 99: correggi le piste ${bad.slice(0, 5).map((s) => s.code).join(', ')}`);
  }
  tx(db, () => {
    db.prepare(
      `UPDATE machine SET driver=:driver, ack_mode=:ack_mode, ack_timeout_ms=:ack_timeout_ms, arduino_enabled=:arduino_enabled,
        arduino_port=:arduino_port, arduino_baud=:arduino_baud, led_fx=:led_fx, led_timeout_ms=:led_timeout_ms, updated_at=:now WHERE id = 1`,
    ).run({ ...c, now });
    const label = { none: 'disattivata', simulator: 'simulatore', serial: 'porte seriali' }[driver];
    logEvent(db, { type: 'machine.comm_settings', actor, level: driver === 'serial' ? 'warn' : 'info', message: `Comunicazione macchina: ${label}, conferma ${c.ack_mode}${c.arduino_enabled ? ', Arduino attivo' : ''}` }, now);
  });
  return getMachine(db);
}
