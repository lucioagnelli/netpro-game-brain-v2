import { EventEmitter } from 'node:events';
import { logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { setDelivery } from '../services/plays.js';
import { encodeVend, hex, ascii, ADIMAC_ACK, ARDUINO } from './protocol.js';
import { serialTransport, simulatedAdimac, simulatedArduino } from './transports.js';

const RETRY_MS = 5000;
const LOG_SIZE = 400;

/**
 * Pista da cui erogare un premio: tra le piste attive, quella con più pezzi stimati
 * (capienza − erogazioni dall'ultimo carico/refill); a parità, quella usata meno di recente.
 * Così le piste si svuotano in modo uniforme, come ipotizza la previsione dei refill.
 */
export function pickSlot(db, contestId) {
  const since =
    db.prepare("SELECT MAX(at) AS at FROM stock_loads WHERE contest_id = ? AND kind IN ('load', 'refill')").get(contestId)?.at ?? '';
  return (
    db
      .prepare(
        `SELECT s.*, s.capacity - COALESCE(v.n, 0) AS estimated
           FROM machine_slots s
           LEFT JOIN (SELECT slot_code, COUNT(*) AS n FROM plays
                       WHERE contest_id = ? AND result = 'win' AND delivery IN ('pending', 'delivered')
                         AND slot_code IS NOT NULL AND played_at >= ? GROUP BY slot_code) v ON v.slot_code = s.code
          WHERE s.enabled = 1 AND s.capacity > 0
          ORDER BY estimated DESC, s.last_vend_at IS NOT NULL, s.last_vend_at, s.row_idx, s.col_idx
          LIMIT 1`,
      )
      .get(contestId, since) ?? null
  );
}

/**
 * Gestisce le due seriali (Adimac e Arduino) e l'erogazione dei premi.
 * Le operazioni sulla macchina passano da una coda: un'erogazione alla volta.
 */
export class MachineController extends EventEmitter {
  constructor({ db, now, factories = {} }) {
    super();
    this.db = db;
    this.now = now;
    this.factories = { serial: serialTransport, simAdimac: simulatedAdimac, simArduino: simulatedArduino, ...factories };
    this.adimac = null;
    this.arduino = null;
    this.state = { adimac: { status: 'off', error: null }, arduino: { status: 'off', error: null } };
    this.config = null;
    this.queue = Promise.resolve();
    this.busy = false;
    this.pending = 0;
    this.logBuf = [];
    this.waiters = { ack: null, led: null };
    this.rx = { adimac: Buffer.alloc(0), arduino: '' };
    this.retryTimer = null;
    this.stopped = true;
    this.lastVend = null;
  }

  // ---------- Registro del traffico (in memoria, visibile in diagnostica) ----------
  log(device, dir, text) {
    const entry = { id: (this.logSeq = (this.logSeq ?? 0) + 1), at: this.now(), device, dir, text };
    this.logBuf.push(entry);
    if (this.logBuf.length > LOG_SIZE) this.logBuf.shift();
    this.emit('log', entry);
  }

  setState(device, status, error = null) {
    const prev = this.state[device];
    this.state[device] = { status, error };
    if (prev.status !== status || prev.error !== error) {
      this.emit('status');
      if (status === 'error') {
        logEvent(this.db, { type: 'machine.comm', level: 'warn', actor: 'machine', message: `${device === 'adimac' ? 'Adimac' : 'Arduino'}: ${error}` }, this.now());
      }
    }
  }

  status() {
    const c = this.config ?? {};
    return {
      driver: c.driver ?? 'none',
      ack_mode: c.ack_mode,
      adimac: { ...this.state.adimac, path: this.adimac?.path ?? null },
      arduino: { ...this.state.arduino, path: this.arduino?.path ?? null, enabled: !!c.arduino_enabled },
      busy: this.busy,
      queue: this.pending,
      last_vend: this.lastVend,
    };
  }

  // ---------- Avvio e connessione ----------
  async start() {
    this.stopped = false;
    this.config = this.db.prepare('SELECT * FROM machine WHERE id = 1').get();
    const c = this.config;
    this.log('system', 'info', `Avvio comunicazione: driver ${c.driver}`);
    if (c.driver === 'none') {
      this.setState('adimac', 'off');
      this.setState('arduino', 'off');
      return;
    }
    if (c.driver === 'simulator') {
      this.adimac = this.factories.simAdimac();
      this.arduino = c.arduino_enabled ? this.factories.simArduino() : null;
    } else {
      this.adimac = await this.factories.serial({ path: c.serial_port, baudRate: c.baud_rate, dataBits: c.data_bits, parity: c.parity, stopBits: c.stop_bits });
      this.arduino = c.arduino_enabled ? await this.factories.serial({ path: c.arduino_port, baudRate: c.arduino_baud, dataBits: 8, parity: 'none', stopBits: 1 }) : null;
    }
    this.wire('adimac', this.adimac);
    if (this.arduino) this.wire('arduino', this.arduino);
    else this.setState('arduino', 'off');
    await this.connect();
  }

  wire(device, t) {
    t.on('data', (d) => this.onData(device, d));
    t.on('error', (e) => this.setState(device, 'error', e.message));
    t.on('close', () => {
      if (this.stopped) return;
      this.log(device, 'info', 'Porta chiusa');
      this.setState(device, 'error', 'Porta chiusa');
      this.scheduleRetry();
    });
  }

  async connect() {
    for (const [device, t] of [['adimac', this.adimac], ['arduino', this.arduino]]) {
      if (!t || t.isOpen) continue;
      try {
        await t.open();
        this.log(device, 'info', `Connesso a ${t.path}`);
        this.setState(device, 'connected');
      } catch (e) {
        this.log(device, 'error', `Connessione a ${t.path} non riuscita: ${e.message}`);
        this.setState(device, 'error', e.message);
        this.scheduleRetry();
      }
    }
  }

  scheduleRetry() {
    if (this.retryTimer || this.stopped) return;
    this.retryTimer = setTimeout(() => {
      this.retryTimer = null;
      if (!this.stopped) this.connect();
    }, RETRY_MS);
    this.retryTimer.unref?.();
  }

  async stop() {
    this.stopped = true;
    clearTimeout(this.retryTimer);
    this.retryTimer = null;
    for (const t of [this.adimac, this.arduino]) {
      if (!t) continue;
      t.removeAllListeners();
      await t.close().catch(() => {});
    }
    this.adimac = null;
    this.arduino = null;
    for (const k of Object.keys(this.waiters)) this.waiters[k]?.reject(new Error('Comunicazione interrotta'));
  }

  async restart() {
    await this.stop();
    await this.start();
    this.emit('status');
  }

  // ---------- Ricezione ----------
  onData(device, data) {
    if (device === 'adimac') {
      this.log('adimac', 'rx', hex(data));
      this.rx.adimac = Buffer.concat([this.rx.adimac, data]).subarray(-32);
      if (this.rx.adimac.includes(ADIMAC_ACK)) {
        this.rx.adimac = Buffer.alloc(0);
        this.waiters.ack?.resolve();
      }
      return;
    }
    this.log('arduino', 'rx', ascii(data));
    // Messaggi di un carattere; a capo e spazi ignorati.
    for (const ch of data.toString('latin1').replace(/\s/g, '')) {
      if (ch === ARDUINO.LED_END) this.waiters.led?.resolve();
      else if (ch === ARDUINO.BUTTON) {
        this.log('arduino', 'info', 'Pulsante premuto');
        this.emit('button');
      }
    }
  }

  wait(kind, ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiters[kind] = null;
        reject(Object.assign(new Error('timeout'), { timeout: true }));
      }, ms);
      this.waiters[kind] = {
        resolve: () => {
          clearTimeout(timer);
          this.waiters[kind] = null;
          resolve();
        },
        reject: (e) => {
          clearTimeout(timer);
          this.waiters[kind] = null;
          reject(e);
        },
      };
    });
  }

  enqueue(fn) {
    this.pending++;
    this.emit('status');
    const run = async () => {
      this.busy = true;
      this.emit('status');
      try {
        return await fn();
      } finally {
        this.busy = false;
        this.pending--;
        this.emit('status');
      }
    };
    const p = this.queue.then(run, run);
    this.queue = p.catch(() => {});
    return p;
  }

  // ---------- Operazioni ----------
  ensure(device) {
    const t = device === 'adimac' ? this.adimac : this.arduino;
    if (!this.config || this.config.driver === 'none') throw new AppError('Comunicazione con la macchina disattivata', { status: 409, code: 'MACHINE_OFF' });
    if (!t || !t.isOpen) throw new AppError(`${device === 'adimac' ? 'Adimac' : 'Arduino'} non connesso`, { status: 409, code: 'MACHINE_OFFLINE' });
    return t;
  }

  /** Effetto LED: invia 'L' e attende 'E'. Restituisce false se l'Arduino non risponde in tempo. */
  async runLed() {
    const t = this.ensure('arduino');
    const done = this.wait('led', this.config.led_timeout_ms);
    this.log('arduino', 'tx', ARDUINO.LED_START);
    await t.write(Buffer.from(ARDUINO.LED_START));
    try {
      await done;
      this.log('arduino', 'info', 'Effetto LED terminato');
      return true;
    } catch (e) {
      if (!e.timeout) throw e;
      this.log('arduino', 'error', `Nessuna fine effetto LED (E) entro ${this.config.led_timeout_ms} ms: proseguo con l'erogazione`);
      return false;
    }
  }

  /** Invia il comando di erogazione e, secondo ack_mode, attende la conferma. */
  async runVend(code) {
    const t = this.ensure('adimac');
    const frame = encodeVend(code);
    const mode = this.config.ack_mode;
    const started = Date.now();
    this.rx.adimac = Buffer.alloc(0);
    const ack = mode === 'none' ? null : this.wait('ack', this.config.ack_timeout_ms);
    this.log('adimac', 'tx', `${hex(frame)}   (erogazione pista ${code})`);
    await t.write(frame);
    let acked = null;
    if (ack) {
      try {
        await ack;
        acked = true;
        this.log('adimac', 'info', `Conferma aa 30 aa ricevuta in ${Date.now() - started} ms`);
      } catch (e) {
        if (!e.timeout) throw e;
        acked = false;
        this.log('adimac', 'error', `Nessuna conferma entro ${this.config.ack_timeout_ms} ms`);
      }
    }
    const ok = mode !== 'required' || acked === true;
    this.lastVend = { at: this.now(), code, ok, acked, ms: Date.now() - started };
    return this.lastVend;
  }

  /** Erogazione di prova di una pista (dalla diagnostica), senza giocata. */
  testVend(code, actor) {
    return this.enqueue(async () => {
      const r = await this.runVend(code);
      logEvent(this.db, { type: 'machine.test_vend', actor, level: 'warn', message: `Erogazione di prova pista ${code}: ${r.ok ? 'inviata' : 'non confermata'}${r.acked ? ' (conferma ricevuta)' : ''}` }, this.now());
      return r;
    });
  }

  testLed() {
    return this.enqueue(() => this.runLed());
  }

  /** Simula la pressione del pulsante (solo simulatore). */
  pressButton() {
    if (this.config?.driver !== 'simulator' || !this.arduino?.press) throw new AppError('Disponibile solo con il simulatore e l\'Arduino attivo');
    this.arduino.press();
  }

  /**
   * Eroga il premio di una giocata vincente: sceglie la pista, effetto LED (se previsto),
   * comando alla Adimac, poi aggiorna la consegna della giocata.
   */
  deliverWin(playId) {
    return this.enqueue(async () => {
      const play = this.db.prepare('SELECT * FROM plays WHERE id = ?').get(playId);
      if (!play || play.result !== 'win' || play.delivery !== 'pending') return null;
      if (!this.config || this.config.driver === 'none') return null; // consegna manuale
      const done = (status, slot, note) => {
        setDelivery(this.db, play.id, { status, slot, note }, 'machine', this.now());
        this.emit('delivery', { playId: play.id, contestId: play.contest_id, status, slot });
        return { status, slot, note };
      };
      const slot = pickSlot(this.db, play.contest_id);
      if (!slot) return done('failed', null, 'Nessuna pista attiva con capienza: consegnare il premio a mano');
      try {
        if (this.arduino && this.config.led_fx) await this.runLed();
        const r = await this.runVend(slot.code);
        this.db.prepare('UPDATE machine_slots SET last_vend_at = ? WHERE id = ?').run(this.now(), slot.id);
        if (!r.ok) return done('failed', slot.code, 'Conferma di erogazione non ricevuta dalla macchina');
        return done('delivered', slot.code, r.acked === false ? 'Comando inviato, conferma della macchina non ricevuta' : null);
      } catch (e) {
        this.log('adimac', 'error', `Erogazione giocata #${play.id} non riuscita: ${e.message}`);
        return done('failed', slot.code, `Erogazione non riuscita: ${e.message}`);
      }
    });
  }
}
