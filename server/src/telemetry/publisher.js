import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import mqtt from 'mqtt';
import { logEvent } from '../db.js';
import { AppError, toInt, str } from '../errors.js';
import { signPayload } from './signature.js';
import { statusPayload, contestsPayload, statsPayload, slotsPayload, playsBatch, eventsBatch, pendingCounts } from './payloads.js';

const STATS_DEBOUNCE_MS = 10_000; // dopo una giocata le statistiche partono entro 10 s
const STATUS_THROTTLE_MS = 3_000; // un cambio di stato (macchina, touchscreen) parte subito, al massimo ogni 3 s
const SYNC_EVERY_MS = 15_000;

/** Configurazione (password e chiave non escono mai dal server). */
export function getTelemetryConfig(db) {
  const t = db.prepare('SELECT * FROM telemetry WHERE id = 1').get();
  const { password, sign_key, ...rest } = t;
  return { ...rest, enabled: !!t.enabled, has_password: !!password, has_key: !!sign_key };
}

/**
 * Salva la configurazione. Accetta anche la "stringa di collegamento" generata dal monitoraggio:
 *   mqtts://<utente>:<password>@<broker>:8883/?id=<identificativo macchina>&key=<chiave di firma>
 * Se cambia l'identità della macchina, si reinvia tutto.
 */
export function saveTelemetryConfig(db, input, actor, now) {
  const prev = db.prepare('SELECT * FROM telemetry WHERE id = 1').get();
  const next = {
    enabled: input.enabled ? 1 : 0,
    broker_url: str(input.broker_url, 300),
    username: str(input.username, 100),
    password: input.password ? String(input.password).slice(0, 200) : prev.password,
    machine_id: str(input.machine_id, 64),
    sign_key: input.sign_key ? String(input.sign_key).trim().slice(0, 200) : prev.sign_key,
    status_interval_s: toInt(input.status_interval_s ?? prev.status_interval_s, { min: 15, max: 3600, field: 'Intervallo dello stato' }),
    stats_interval_s: toInt(input.stats_interval_s ?? prev.stats_interval_s, { min: 60, max: 86400, field: 'Intervallo delle statistiche' }),
  };
  const link = str(input.link, 500);
  if (link) {
    let u;
    try {
      u = new URL(link);
    } catch {
      throw new AppError('Stringa di collegamento non valida');
    }
    const id = u.searchParams.get('id');
    const key = u.searchParams.get('key');
    if (!['mqtt:', 'mqtts:'].includes(u.protocol) || !u.username || !u.password || !id || !key) {
      throw new AppError('Stringa di collegamento incompleta: copiala di nuovo dal monitoraggio (mqtts://utente:password@server:porta/?id=…&key=…)');
    }
    next.username = decodeURIComponent(u.username);
    next.password = decodeURIComponent(u.password);
    next.machine_id = id;
    next.sign_key = key;
    next.broker_url = `${u.protocol}//${u.host}`;
  }
  if (next.broker_url) {
    let u;
    try {
      u = new URL(next.broker_url);
    } catch {
      throw new AppError('Indirizzo del broker non valido (es. mqtts://monitor.esempio.it:8883)');
    }
    if (!['mqtt:', 'mqtts:'].includes(u.protocol)) throw new AppError("L'indirizzo del broker deve iniziare con mqtts:// (o mqtt:// solo per prove in rete locale)");
    next.broker_url = `${u.protocol}//${u.host}`;
  }
  if (next.machine_id && !/^[\w.-]{1,64}$/.test(next.machine_id)) throw new AppError('Identificativo della macchina non valido');
  if (next.enabled && (!next.broker_url || !next.username || !next.password || !next.machine_id || !next.sign_key)) {
    throw new AppError('Per attivare il monitoraggio incolla la stringa di collegamento generata dal monitoraggio');
  }
  const identityChanged = next.machine_id !== prev.machine_id || next.broker_url !== prev.broker_url;
  db.prepare(
    `UPDATE telemetry SET enabled = :enabled, broker_url = :broker_url, username = :username, password = :password,
       machine_id = :machine_id, sign_key = :sign_key,
       status_interval_s = :status_interval_s, stats_interval_s = :stats_interval_s, updated_at = :now
       ${identityChanged ? ', plays_seq = 0, events_id = 0' : ''} WHERE id = 1`,
  ).run({ ...next, now });
  logEvent(
    db,
    {
      type: 'telemetry.config',
      actor,
      message: `Monitoraggio remoto ${next.enabled ? `attivo verso ${next.broker_url} come ${next.machine_id}` : 'disattivato'}${identityChanged && next.machine_id ? ' (nuova identità: si reinviano tutte le giocate)' : ''}`,
    },
    now,
  );
  return getTelemetryConfig(db);
}

/** Reinvio completo di giocate ed eventi (es. dopo un problema sul server di monitoraggio). */
export function resetSync(db, actor, now) {
  db.prepare('UPDATE telemetry SET plays_seq = 0, events_id = 0 WHERE id = 1').run();
  logEvent(db, { type: 'telemetry.resync', actor, level: 'warn', message: 'Monitoraggio remoto: reinvio completo di giocate ed eventi' }, now);
}

/**
 * Invio dei dati al monitoraggio remoto via MQTT.
 *  - npgb/v1/<id>/online   (retained, anche come "testamento" se la connessione cade)
 *  - npgb/v1/<id>/status   (retained, periodico e ai cambi di stato)
 *  - npgb/v1/<id>/contests (retained) e npgb/v1/<id>/stats/<codice concorso> (retained, solo se cambiano)
 *  - npgb/v1/<id>/plays e /events (QoS 1, a blocchi, con cursore salvato solo dopo la conferma del broker:
 *    nulla si perde se la rete o il Raspberry si fermano)
 */
export class Telemetry extends EventEmitter {
  constructor({ db, now, machine = null, kiosk = null, app = {}, dataDir = '.', connect = mqtt.connect }) {
    super();
    Object.assign(this, { db, now, machine, kiosk, app, dataDir, connect });
    this.client = null;
    this.timers = [];
    this.state = { status: 'off', error: null };
    this.hashes = new Map();
    this.last = { status: null, stats: null, plays: null, connected: null };
    this.syncing = null;
    this.statsTimer = null;
    this.statusTimer = null;
    this.lastStatusAt = 0;
  }

  setState(status, error = null) {
    if (this.state.status === status && this.state.error === error) return;
    const prev = this.state.status;
    this.state = { status, error };
    if (status === 'connected') this.last.connected = this.now();
    if (status === 'error' && prev !== 'error') {
      logEvent(this.db, { type: 'telemetry.error', level: 'warn', actor: 'telemetry', message: `Monitoraggio remoto: ${error}` }, this.now());
    }
    this.emit('status');
  }

  info() {
    const cfg = getTelemetryConfig(this.db);
    return { ...this.state, enabled: cfg.enabled, broker_url: cfg.broker_url, username: cfg.username, machine_id: cfg.machine_id, last: this.last, pending: pendingCounts(this.db, cfg) };
  }

  get prefix() {
    return `npgb/v1/${this.cfg.machine_id}`;
  }

  /** Contenuto firmato con la chiave della macchina (il monitoraggio scarta i messaggi non firmati). */
  signed(kind, body) {
    const topic = `${this.prefix}/${kind}`;
    return signPayload(this.cfg.sign_key, topic, typeof body === 'string' ? body : JSON.stringify(body));
  }

  start() {
    this.cfg = this.db.prepare('SELECT * FROM telemetry WHERE id = 1').get();
    const c = this.cfg;
    if (!c.enabled) return this.setState('off');
    this.setState('connecting');
    const online = (on) => ({ v: 1, online: on, ts: this.now(), install: c.install_id });
    this.client = this.connect(c.broker_url, {
      username: c.username,
      password: c.password,
      clientId: `npgb-${c.machine_id}-${crypto.randomBytes(3).toString('hex')}`,
      clean: true,
      // 20 s: se la corrente manca, il broker pubblica "offline" (testamento) dopo circa 30 s.
      keepalive: 20,
      reconnectPeriod: 10_000,
      connectTimeout: 20_000,
      will: { topic: `${this.prefix}/online`, payload: this.signed('online', online(false)), qos: 1, retain: true },
    });
    this.client.on('connect', async () => {
      this.setState('connected');
      this.hashes.clear(); // dopo una riconnessione si ripubblica tutto una volta
      try {
        await this.pub('online', online(true), true);
        await this.publishStatus();
        await this.publishStats();
        this.sync();
      } catch (e) {
        this.setState('error', e.message);
      }
    });
    this.client.on('error', (e) => this.setState('error', e.code === 5 || /Not authorized|Bad user/i.test(e.message) ? 'credenziali rifiutate dal broker' : e.message));
    this.client.on('offline', () => this.state.status === 'connected' && this.setState('connecting'));
    this.client.on('close', () => this.state.status === 'connected' && this.setState('connecting'));
    this.timers.push(setInterval(() => this.publishStatus().catch(() => {}), c.status_interval_s * 1000));
    this.timers.push(setInterval(() => this.publishStats().catch(() => {}), c.stats_interval_s * 1000));
    this.timers.push(setInterval(() => this.sync(), SYNC_EVERY_MS));
    for (const t of this.timers) t.unref?.();
  }

  async stop() {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    clearTimeout(this.statsTimer);
    clearTimeout(this.statusTimer);
    if (this.client) {
      const cl = this.client;
      this.client = null;
      // Uscita regolare: si segnala "offline" (il testamento vale solo per le cadute).
      if (cl.connected) await cl.publishAsync(`${this.prefix}/online`, this.signed('online', { v: 1, online: false, ts: this.now(), install: this.cfg.install_id }), { qos: 1, retain: true }).catch(() => {});
      await cl.endAsync().catch(() => {});
    }
    this.setState('off');
  }

  async restart() {
    await this.stop();
    this.start();
  }

  pub(kind, payload, retain = false) {
    if (!this.client?.connected) return Promise.resolve(false);
    return this.client.publishAsync(`${this.prefix}/${kind}`, this.signed(kind, payload), { qos: 1, retain }).then(() => true);
  }

  async publishStatus() {
    if (!this.client?.connected) return;
    this.lastStatusAt = Date.now();
    const payload = statusPayload({
      db: this.db,
      now: this.now,
      machine: this.machine,
      kiosk: this.kiosk,
      app: this.app,
      dataDir: this.dataDir,
      pending: pendingCounts(this.db, this.db.prepare('SELECT plays_seq, events_id FROM telemetry WHERE id = 1').get()),
    });
    if (await this.pub('status', payload, true)) this.last.status = payload.ts;
  }

  /** Elenco concorsi e statistiche di ogni concorso, inviati solo se cambiati dall'ultimo invio. */
  async publishStats() {
    if (!this.client?.connected) return;
    const send = async (key, kind, payload) => {
      const { ts, ...content } = payload;
      const h = crypto.createHash('sha1').update(JSON.stringify(content)).digest('hex');
      if (this.hashes.get(key) === h) return;
      if (await this.pub(kind, payload, true)) this.hashes.set(key, h);
    };
    const list = contestsPayload(this.db, this.now);
    await send('contests', 'contests', list);
    await send('slots', 'slots', slotsPayload(this.db, this.now));
    for (const c of this.db.prepare('SELECT id, code FROM contests').all()) {
      await send(`stats:${c.code}`, `stats/${c.code}`, statsPayload(this.db, c.id, this.now));
    }
    this.last.stats = this.now();
  }

  /** Invia giocate ed eventi non ancora confermati; il cursore avanza solo dopo la conferma del broker. */
  sync() {
    if (this.syncing || !this.client?.connected) return this.syncing;
    // L'invio parte al giro successivo (then): così il flag è già impostato anche se non c'è nulla da inviare.
    this.syncing = Promise.resolve()
      .then(() => this.syncAll())
      .catch((e) => this.setState('error', `invio non riuscito: ${e.message}`))
      .finally(() => {
        this.syncing = null;
      });
    return this.syncing;
  }

  async syncAll() {
    for (const [kind, col, batch] of [
      ['plays', 'plays_seq', playsBatch],
      ['events', 'events_id', eventsBatch],
    ]) {
      for (;;) {
        const cursor = this.db.prepare(`SELECT ${col} AS c, install_id FROM telemetry WHERE id = 1`).get();
        const b = batch(this.db, cursor.c);
        if (!b.rows.length) break;
        const ok = await this.pub(kind, { v: 1, ts: this.now(), install: cursor.install_id, [kind]: b.rows });
        if (!ok) return;
        this.db.prepare(`UPDATE telemetry SET ${col} = ? WHERE id = 1 AND ${col} = ?`).run(b.last, cursor.c);
        if (kind === 'plays') this.last.plays = this.now();
      }
    }
  }

  /** Chiamato a ogni modifica nel gestionale (giocata, consegna, stato macchina...). */
  notify(type) {
    if (!this.client?.connected) return;
    if (type === 'machine-log' || type === 'telemetry' || type === 'slot-test') return;
    if (type === 'machine-status' || type === 'machine' || type === 'kiosk-screen' || type === 'maintenance') {
      if (this.statusTimer) return;
      const wait = Math.max(0, STATUS_THROTTLE_MS - (Date.now() - this.lastStatusAt));
      this.statusTimer = setTimeout(() => {
        this.statusTimer = null;
        this.publishStatus().catch(() => {});
      }, wait);
      return;
    }
    this.sync();
    if (!this.statsTimer) {
      this.statsTimer = setTimeout(() => {
        this.statsTimer = null;
        this.publishStats().catch(() => {});
        this.publishStatus().catch(() => {});
      }, STATS_DEBOUNCE_MS);
    }
  }
}
