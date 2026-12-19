import { EventEmitter } from 'node:events';
import { logEvent } from '../db.js';
import { AppError } from '../errors.js';
import { setDelivery } from '../services/plays.js';
import { setServiceDelivery } from '../services/service.js';
import { encodeVend, hex, ADIMAC_ACK } from './protocol.js';
import { serialTransport, simulatedAdimac } from './transports.js';

const RETRY_MS = 5000;
const LOG_SIZE = 400;

/**
 * Pista da cui erogare un premio: tra le piste attive che contengono quel premio (tutte, con il premio
 * unico), quella con più pezzi stimati (capienza − erogazioni dall'ultimo carico/refill di quel premio);
 * a parità, quella usata meno di recente. Così le piste dello stesso premio si svuotano in modo uniforme.
 */
export function pickSlot(db, contestId, prizeId = null) {
  const contest = db.prepare('SELECT id, prize_mode FROM contests WHERE id = ?').get(contestId);
  const multi = contest?.prize_mode === 'multi' && prizeId != null;
  const sinceSql = multi
    ? "SELECT MAX(at) AS at FROM stock_loads WHERE contest_id = ? AND prize_id = ? AND kind IN ('load', 'refill')"
    : "SELECT MAX(at) AS at FROM stock_loads WHERE contest_id = ? AND kind IN ('load', 'refill')";
  const since = (multi ? db.prepare(sinceSql).get(contestId, prizeId) : db.prepare(sinceSql).get(contestId))?.at ?? '';
  const join = multi ? 'JOIN prize_slots ps ON ps.contest_id = :contest AND ps.prize_id = :prize AND ps.row_idx = s.row_idx AND ps.col_idx = s.col_idx' : '';
  const sql = `SELECT s.*, s.capacity - COALESCE(v.n, 0) AS estimated
       FROM machine_slots s ${join}
       LEFT JOIN (SELECT slot_code, COUNT(*) AS n FROM plays
                   WHERE contest_id = :contest AND result = 'win' AND delivery IN ('pending', 'delivered')
                     AND slot_code IS NOT NULL AND played_at >= :since GROUP BY slot_code) v ON v.slot_code = s.code
      WHERE s.enabled = 1 AND s.capacity > 0
      ORDER BY estimated DESC, s.last_vend_at IS NOT NULL, s.last_vend_at, s.row_idx, s.col_idx
      LIMIT 1`;
  return db.prepare(sql).get(multi ? { contest: contestId, prize: prizeId, since } : { contest: contestId, since }) ?? null;
}

/**
 * Gestisce la seriale della Adimac e l'erogazione dei premi.
 * Le erogazioni passano da una coda: un comando alla volta.
 */
export class MachineController extends EventEmitter {
  constructor({ db, now, factories = {} }) {
    super();
    this.db = db;
    this.now = now;
    this.factories = { serial: serialTransport, simAdimac: simulatedAdimac, ...factories };
    this.port = null;
    this.state = { status: 'off', error: null };
    this.config = null;
    this.queue = Promise.resolve();
    this.busy = false;
    this.pending = 0;
    this.logBuf = [];
    this.logSeq = 0;
    this.ackWaiter = null;
    this.rx = Buffer.alloc(0);
    this.retryTimer = null;
    this.stopped = true;
    this.lastVend = null;
  }

  // ---------- Registro del traffico (in memoria, visibile nella pagina Macchina) ----------
  log(dir, text) {
    const entry = { id: ++this.logSeq, at: this.now(), dir, text };
    this.logBuf.push(entry);
    if (this.logBuf.length > LOG_SIZE) this.logBuf.shift();
    this.emit('log', entry);
  }

  setState(status, error = null) {
    const prev = this.state;
    this.state = { status, error };
    if (prev.status === status && prev.error === error) return;
    this.emit('status');
    // Errori della seriale: livello "error", così arrivano subito al monitoraggio (e alle notifiche).
    if (status === 'error') logEvent(this.db, { type: 'machine.comm', level: 'error', actor: 'machine', message: `Comunicazione con la macchina in errore: ${error}` }, this.now());
    else if (status === 'connected' && prev.status === 'error') logEvent(this.db, { type: 'machine.comm', actor: 'machine', message: 'Comunicazione con la macchina ripristinata' }, this.now());
  }

  status() {
    const c = this.config ?? {};
    return {
      driver: c.driver ?? 'none',
      ack_mode: c.ack_mode,
      ...this.state,
      path: this.port?.path ?? null,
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
    this.log('info', `Avvio comunicazione: ${{ none: 'disattivata', simulator: 'simulatore', serial: 'porta seriale' }[c.driver]}`);
    if (c.driver === 'none') return this.setState('off');
    this.port =
      c.driver === 'simulator'
        ? this.factories.simAdimac()
        : await this.factories.serial({ path: c.serial_port, baudRate: c.baud_rate, dataBits: c.data_bits, parity: c.parity, stopBits: c.stop_bits });
    this.port.on('data', (d) => this.onData(d));
    this.port.on('error', (e) => this.setState('error', e.message));
    this.port.on('close', () => {
      if (this.stopped) return;
      this.log('error', 'Porta chiusa');
      this.setState('error', 'Porta chiusa');
      this.scheduleRetry();
    });
    await this.connect();
  }

  async connect() {
    if (!this.port || this.port.isOpen) return;
    try {
      await this.port.open();
      this.log('info', `Connesso a ${this.port.path}`);
      this.setState('connected');
    } catch (e) {
      this.log('error', `Connessione a ${this.port.path} non riuscita: ${e.message}`);
      this.setState('error', e.message);
      this.scheduleRetry();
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
    if (this.port) {
      this.port.removeAllListeners();
      await this.port.close().catch(() => {});
      this.port = null;
    }
    this.ackWaiter?.reject(new Error('Comunicazione interrotta'));
  }

  async restart() {
    await this.stop();
    await this.start();
    this.emit('status');
  }

  // ---------- Ricezione ----------
  onData(data) {
    this.log('rx', hex(data));
    // La conferma può arrivare spezzata in più pacchetti: si accumula fino a riconoscerla.
    this.rx = Buffer.concat([this.rx, data]).subarray(-32);
    if (this.rx.includes(ADIMAC_ACK)) {
      this.rx = Buffer.alloc(0);
      this.ackWaiter?.resolve();
    }
  }

  waitAck(ms) {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.ackWaiter = null;
        reject(Object.assign(new Error('timeout'), { timeout: true }));
      }, ms);
      const settle = (fn) => (v) => {
        clearTimeout(timer);
        this.ackWaiter = null;
        fn(v);
      };
      this.ackWaiter = { resolve: settle(resolve), reject: settle(reject) };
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

  // ---------- Erogazione ----------
  ensurePort() {
    if (!this.config || this.config.driver === 'none') throw new AppError('Comunicazione con la macchina disattivata', { status: 409, code: 'MACHINE_OFF' });
    if (!this.port || !this.port.isOpen) throw new AppError('Macchina non connessa', { status: 409, code: 'MACHINE_OFFLINE' });
    return this.port;
  }

  /** Invia il comando di erogazione e, secondo ack_mode, attende la conferma. */
  async runVend(code) {
    const port = this.ensurePort();
    const frame = encodeVend(code);
    const mode = this.config.ack_mode;
    const started = Date.now();
    this.rx = Buffer.alloc(0);
    const ack = mode === 'none' ? null : this.waitAck(this.config.ack_timeout_ms);
    this.log('tx', `${hex(frame)}   (erogazione pista ${code})`);
    await port.write(frame);
    let acked = null;
    if (ack) {
      try {
        await ack;
        acked = true;
        this.log('info', `Conferma aa 30 aa ricevuta in ${Date.now() - started} ms`);
      } catch (e) {
        if (!e.timeout) throw e;
        acked = false;
        this.log('error', `Nessuna conferma entro ${this.config.ack_timeout_ms} ms`);
        logEvent(this.db, { type: 'machine.ack', level: 'error', actor: 'machine', message: `Nessuna conferma della macchina entro ${this.config.ack_timeout_ms} ms dopo il comando di erogazione (pista ${code})` }, this.now());
      }
    }
    const ok = mode !== 'required' || acked === true;
    this.lastVend = { at: this.now(), code, ok, acked, ms: Date.now() - started };
    return this.lastVend;
  }

  /** Erogazione di prova di una pista (dalla pagina Macchina), senza giocata. */
  testVend(code, actor) {
    return this.enqueue(async () => {
      const r = await this.runVend(code);
      logEvent(this.db, { type: 'machine.test_vend', actor, level: 'warn', message: `Erogazione di prova pista ${code}: ${r.ok ? 'inviata' : 'non confermata'}${r.acked ? ' (conferma ricevuta)' : ''}` }, this.now());
      return r;
    });
  }

  /**
   * Eroga il premio di una giocata vincente: sceglie la pista, invia il comando alla Adimac,
   * poi aggiorna la consegna della giocata.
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
      const moment = play.moment_id ? this.db.prepare('SELECT prize_id FROM winning_moments WHERE id = ?').get(play.moment_id) : null;
      const slot = pickSlot(this.db, play.contest_id, moment?.prize_id ?? null);
      if (!slot) return done('failed', null, 'Nessuna pista attiva con capienza per questo premio: consegnare il premio a mano');
      try {
        const r = await this.runVend(slot.code);
        this.db.prepare('UPDATE machine_slots SET last_vend_at = ? WHERE id = ?').run(this.now(), slot.id);
        if (!r.ok) return done('failed', slot.code, 'Conferma di erogazione non ricevuta dalla macchina');
        return done('delivered', slot.code, r.acked === false ? 'Comando inviato, conferma della macchina non ricevuta' : null);
      } catch (e) {
        this.log('error', `Erogazione giocata #${play.id} non riuscita: ${e.message}`);
        return done('failed', slot.code, `Erogazione non riuscita: ${e.message}`);
      }
    });
  }

  /**
   * Eroga il premio di una giocata di prova (codice di servizio). Stessa scelta della pista delle
   * giocate vere, ma la scorta non cambia: il premio di prova viene rimesso nella macchina.
   * L'ora dell'ultima erogazione della pista si aggiorna, così prove successive usano piste diverse.
   */
  deliverService(playId) {
    return this.enqueue(async () => {
      const play = this.db.prepare('SELECT * FROM service_plays WHERE id = ?').get(playId);
      if (!play || play.result !== 'win' || play.delivery !== 'pending') return null;
      const done = (status, slot, note) => {
        setServiceDelivery(this.db, play.id, { status, slot, note }, this.now());
        this.emit('delivery', { playId: `T${play.id}`, contestId: play.contest_id, status, slot, service: true });
        return { status, slot, note };
      };
      if (!this.config || this.config.driver === 'none') return done('failed', null, 'Comunicazione con la macchina disattivata');
      const slot = pickSlot(this.db, play.contest_id, play.prize_id ?? null);
      if (!slot) return done('failed', null, 'Nessuna pista attiva con capienza per questo premio');
      try {
        const r = await this.runVend(slot.code);
        this.db.prepare('UPDATE machine_slots SET last_vend_at = ? WHERE id = ?').run(this.now(), slot.id);
        logEvent(this.db, { type: 'service.vend', actor: 'machine', contestId: play.contest_id, message: `Prova: premio erogato dalla pista ${slot.code} (da rimettere nella pista)` }, this.now());
        if (!r.ok) return done('failed', slot.code, 'Conferma di erogazione non ricevuta dalla macchina');
        return done('delivered', slot.code, r.acked === false ? 'Comando inviato, conferma della macchina non ricevuta' : null);
      } catch (e) {
        this.log('error', `Erogazione di prova #${play.id} non riuscita: ${e.message}`);
        return done('failed', slot.code, `Erogazione non riuscita: ${e.message}`);
      }
    });
  }
}
