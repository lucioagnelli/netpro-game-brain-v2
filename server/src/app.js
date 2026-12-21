import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieSession from 'cookie-session';
import { AppError } from './errors.js';
import { logEvent } from './db.js';
import { nowLocal, WEEKDAYS } from './time.js';
import { createLiveHub } from './live.js';
import { sendXlsx } from './excel.js';
import { contestReportPdf } from './pdf.js';
import { login, changePassword, requireUser, requireAdmin, deviceKeyOk } from './auth.js';
import * as users from './services/users.js';
import * as maintenance from './services/maintenance.js';
import * as simulator from './services/simulator.js';
import * as machine from './services/machine.js';
import * as contests from './services/contests.js';
import * as plan from './services/plan.js';
import * as codes from './services/codes.js';
import * as plays from './services/plays.js';
import * as stats from './services/stats.js';
import * as refill from './services/refill.js';
import * as prizes from './services/prizes.js';
import * as kiosk from './services/kiosk.js';
import { slotStock, currentSlotStock } from './services/slotstock.js';
import * as system from './services/system.js';
import * as service from './services/service.js';
import { getTelemetryConfig, saveTelemetryConfig, resetSync } from './telemetry/publisher.js';
import * as danger from './services/danger.js';
import { SlotTest } from './machine/slottest.js';
import { listSerialPorts } from './machine/transports.js';

const STATUS_IT = { draft: 'Bozza', scheduled: 'Programmato', running: 'In corso', ended: 'Concluso' };
const RESULT_IT = { win: 'Vinto', lose: 'Non vinto', rejected: 'Rifiutato' };
const DELIVERY_IT = { pending: 'In attesa', delivered: 'Consegnato', failed: 'Non riuscito' };
const MOMENT_IT = { won: 'Vinto', due: 'In attesa di giocata', expired: 'Scaduto', future: 'Futuro' };

/**
 * Crea l'applicazione Express.
 * options: { db, sessionSecret, playApiKey, webDist, mediaDir, now, machine, clockOk } — `now` è iniettabile per i test,
 * `machine` è il MachineController (comunicazione seriale); se assente le consegne restano manuali.
 * `clockOk()` dice se l'orologio è sincronizzato: altrimenti il touchscreen resta fuori servizio.
 */
export function createApp({
  db,
  sessionSecret,
  playApiKey,
  webDist,
  mediaDir,
  now = nowLocal,
  secureCookies = false,
  machine: ctl = null,
  clockOk = () => true,
  kioskGuard = kiosk.createKioskGuard(),
  telemetry = null,
  appInfo = {},
  dbFile = null,
  backupDir: backupDirOpt = undefined,
  runCommand = system.runCommand,
}) {
  const app = express();
  const live = createLiveHub();
  app.locals.live = live;
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use(express.json({ limit: '2mb' }));
  app.use(
    cookieSession({
      name: 'npgb',
      keys: [sessionSecret],
      maxAge: 12 * 3600 * 1000,
      httpOnly: true,
      sameSite: 'strict',
      secure: secureCookies,
    }),
  );
  app.use((req, res, next) => {
    // Rinnova la scadenza della sessione a ogni richiesta (finestra scorrevole).
    if (req.session?.user) req.session.touch = Math.floor(Date.now() / 60_000);
    next();
  });

  const api = express.Router();
  const actor = (req) => req.session?.user?.username ?? 'device';
  const changed = (type, contestId) => live.emit(type, { contestId: contestId == null ? null : Number(contestId) });

  // Eventi della macchina verso il browser: traffico seriale, stato della porta, consegne.
  if (ctl) {
    ctl.on('log', (entry) => live.emit('machine-log', { entry }));
    ctl.on('status', () => live.emit('machine-status', { status: ctl.status() }));
    ctl.on('delivery', (d) => changed('play', d.contestId));
  }
  const machineCtl = () => {
    if (!ctl) throw new AppError('Comunicazione con la macchina non disponibile', { status: 409, code: 'MACHINE_OFF' });
    return ctl;
  };

  // ---------- Autenticazione ----------
  // Stato minimo per il touchscreen e per il controllo di avvio (nessun dato riservato).
  api.get('/health', (req, res) => res.json({ ok: true, now: now() }));

  api.post('/auth/login', async (req, res) => {
    const user = await login(db, req.body.username, req.body.password, req.ip, now());
    req.session.user = user;
    res.json({ user });
  });
  api.post('/auth/logout', (req, res) => {
    req.session = null;
    res.json({ ok: true });
  });
  // Ruolo letto dal database: un utente eliminato perde la sessione, un cambio di ruolo vale subito.
  api.get('/auth/me', (req, res) => {
    const u = req.session?.user;
    const row = u ? db.prepare('SELECT id, username, role FROM users WHERE id = ?').get(u.id) : null;
    if (u && !row) req.session = null;
    res.json({ user: row ?? null });
  });

  // ---------- Touchscreen (/kiosk) ----------
  // Consentito al browser del Raspberry (connessione locale) e, per le prove, a un operatore che ha
  // fatto l'accesso al gestionale. Da qualunque altro dispositivo in rete è rifiutato.
  // La revisione cambia a ogni avvio del server e con "Ricarica schermo": il touchscreen si ricarica.
  const kioskRev = { boot: Date.now().toString(36), n: 0 };
  const kioskSeen = { at: null };
  const isLocal = (req) => /^(127\.|::1$|::ffff:127\.)/.test(req.socket.remoteAddress ?? '');
  const kioskStateNow = () => kiosk.kioskState(db, now(), { machine: ctl?.status() ?? null, clockOk: clockOk() });
  // Per il monitoraggio remoto: stato del touchscreen con l'ultimo contatto dello schermo.
  // Pagina attuale: dello schermo del Raspberry e, separata, dell'ultimo browser di prova (da un altro
  // dispositivo, dopo l'accesso al gestionale). Il browser di prova vale finché continua a
  // interrogare il server (ogni 5 s); chiusa la scheda sparisce dopo REMOTE_TTL_MS.
  // Mai il codice digitato: solo il nome della pagina.
  const REMOTE_TTL_MS = 20_000;
  const remoteScreen = () => (kioskSeen.remote && Date.now() - kioskSeen.remote.seen < REMOTE_TTL_MS ? kioskSeen.remote.screen : null);
  app.locals.kioskInfo = () => ({
    ...kioskStateNow(),
    last_seen: kioskSeen.at,
    locked: kioskGuard.lockedSeconds(),
    screen: kioskSeen.screen ?? null,
    remote_screen: remoteScreen(),
  });
  const SCREENS = new Set(['boot', 'cover', 'entry', 'checking', 'invalid', 'locked', 'lose', 'win', 'error', 'offline', 'maintenance']);
  const setKioskScreen = (req, input) => {
    const local = isLocal(req);
    if (!local) {
      const wasShown = !!remoteScreen();
      kioskSeen.remote = { screen: kioskSeen.remote?.screen ?? null, seen: Date.now() };
      if (!wasShown && kioskSeen.remote.screen) live.emit('kiosk-screen', {});
    }
    if (!SCREENS.has(input?.name)) return;
    const detail =
      input.name === 'win'
        ? ['pending', 'delivered'].includes(input.delivery)
          ? input.delivery
          : null
        : ['offline', 'error', 'maintenance'].includes(input.name)
          ? String(input.detail ?? '').slice(0, 200) || null
          : null;
    const prev = local ? kioskSeen.screen : kioskSeen.remote.screen;
    if (prev && prev.name === input.name && prev.detail === detail) return;
    const screen = { name: input.name, detail, video: !!input.video, since: now() };
    if (local) kioskSeen.screen = screen;
    else kioskSeen.remote.screen = screen;
    live.emit('kiosk-screen', {});
  };
  // Browser di prova chiuso: lo si toglie (gestionale e monitoraggio aggiornati).
  const remoteTimer = setInterval(() => {
    if (kioskSeen.remote?.screen && !remoteScreen()) {
      kioskSeen.remote = null;
      live.emit('kiosk-screen', {});
    }
  }, 5000);
  remoteTimer.unref();
  api.use('/kiosk', (req, res, next) => {
    if (isLocal(req) || req.session?.user) return next();
    res.status(403).json({ error: "Il touchscreen funziona solo sul Raspberry, oppure dopo aver fatto l'accesso al gestionale", code: 'KIOSK_FORBIDDEN' });
  });
  api.post('/kiosk/screen', (req, res) => {
    setKioskScreen(req, req.body);
    res.json({ ok: true });
  });
  api.get('/kiosk/state', (req, res) => {
    if (isLocal(req)) kioskSeen.at = now();
    if (req.query.screen || !isLocal(req))
      setKioskScreen(req, { name: String(req.query.screen ?? ''), delivery: req.query.delivery, detail: req.query.detail, video: req.query.video === '1' });
    const st = kioskStateNow();
    res.json({
      ...st,
      rev: `${kioskRev.boot}.${kioskRev.n}`,
      local: isLocal(req),
      locked: kioskGuard.lockedSeconds(),
      delivery_timeout_s: Math.max(30, Math.ceil((ctl?.config?.ack_timeout_ms ?? 0) / 1000) + 20),
    });
  });
  api.post('/kiosk/play', (req, res) => {
    const st = kioskStateNow();
    if (!st.ready) throw new AppError(st.message, { status: 409, code: st.reason });
    const locked = kioskGuard.lockedSeconds();
    if (locked) return res.status(429).json({ error: 'Troppi codici non validi', code: 'LOCKED', seconds: locked });
    const source = isLocal(req) ? 'touchscreen' : 'touchscreen-remoto';
    const code = String(req.body.code ?? '').replace(/\s/g, '');
    // Modalità prova: solo codici di servizio, in tabelle separate (nessun effetto su clienti, scorte, statistiche).
    if (st.test) {
      const r = service.servicePlay(db, { code, source }, now());
      changed('service', r.contestId ?? st.contest?.id);
      if (r.result === 'rejected') {
        const g = kioskGuard.fail();
        return res.json({ result: 'invalid', locked: g.locked ? g.seconds : 0 });
      }
      kioskGuard.reset();
      if (r.result === 'win' && ctl) ctl.deliverService(r.playId).catch((e) => console.error('Erogazione di prova', e));
      return res.json({ result: r.result, playId: `T${r.playId}`, prizeMode: r.prizeMode, prize: r.prizeMode === 'multi' ? (r.prize?.name ?? null) : null, test: true });
    }
    // Codice di servizio senza modalità prova: rifiutato come un codice non valido, senza toccare i codici dei clienti.
    if (st.contest?.use_codes !== false && service.isServiceCode(db, code)) {
      service.rejectServiceOutsideTest(db, code, source, now());
      const g = kioskGuard.fail();
      return res.json({ result: 'invalid', locked: g.locked ? g.seconds : 0 });
    }
    let r;
    try {
      r = plays.play(db, { code, source }, now());
    } catch (e) {
      // Concorso senza codici: pausa minima tra due giocate non ancora trascorsa.
      if (e.code === 'PLAY_PAUSE') return res.status(429).json({ error: e.message, code: 'PLAY_PAUSE', seconds: e.details.seconds });
      throw e;
    }
    changed('play', r.contestId);
    if (r.result === 'rejected') {
      const g = kioskGuard.fail();
      if (g.locked) {
        logEvent(
          db,
          {
            type: 'kiosk.locked',
            level: 'warn',
            actor: 'touchscreen',
            contestId: r.contestId,
            message: `Touchscreen bloccato per ${g.seconds} secondi dopo troppi codici non validi di seguito`,
          },
          now(),
        );
      }
      return res.json({ result: 'invalid', locked: g.locked ? g.seconds : 0 });
    }
    kioskGuard.reset();
    if (r.result === 'win' && ctl) ctl.deliverWin(r.playId).catch((e) => console.error('Erogazione', e));
    res.json({ result: r.result, playId: r.playId, prizeMode: r.prizeMode, prize: r.prizeMode === 'multi' ? (r.prize?.name ?? null) : null });
  });
  api.get('/kiosk/plays/:id', (req, res) => {
    if (/^T\d+$/.test(req.params.id)) {
      const t = db.prepare("SELECT id, delivery, slot_code FROM service_plays WHERE id = ? AND result = 'win'").get(Number(req.params.id.slice(1)));
      if (!t) throw new AppError('Giocata non trovata', { status: 404, code: 'NOT_FOUND' });
      return res.json({ id: `T${t.id}`, delivery: t.delivery, slot: t.slot_code });
    }
    const p = db.prepare("SELECT id, result, delivery, slot_code FROM plays WHERE id = ? AND result = 'win'").get(Number(req.params.id));
    if (!p) throw new AppError('Giocata non trovata', { status: 404, code: 'NOT_FOUND' });
    res.json({ id: p.id, delivery: p.delivery, slot: p.slot_code });
  });

  // ---------- Touchscreen in modalità manutenzione ----------
  // Solo dal touchscreen (o da un operatore autenticato) e solo con la manutenzione attiva.
  const kioskActor = (req) => (isLocal(req) ? 'touchscreen (manutenzione)' : `${actor(req)} (touchscreen, manutenzione)`);
  api.use('/kiosk/maintenance', (req, res, next) => {
    if (maintenance.getMaintenance(db, now()).active) return next();
    res.status(409).json({ error: 'La modalità manutenzione non è attiva', code: 'NO_MAINTENANCE' });
  });
  api.get('/kiosk/maintenance', (req, res) => {
    const m = machine.getMachine(db);
    res.json({
      maintenance: maintenance.getMaintenance(db, now()),
      machine: { name: m.name, serial_number: m.serial_number, rows: m.rows, cols: m.cols, slots: m.slots, summary: m.summary },
      stock: currentSlotStock(db, now()),
      status: ctl?.status() ?? null,
      slot_test: app.locals.slotTest?.info() ?? null,
    });
  });
  api.post('/kiosk/maintenance/slots', (req, res) => {
    // Dal touchscreen solo capienza e attivazione delle piste (codici e molle restano al gestionale).
    const list = (Array.isArray(req.body?.slots) ? req.body.slots : []).map((s) => ({ id: s.id, capacity: s.capacity, enabled: s.enabled }));
    const m = machine.updateSlots(db, list, kioskActor(req), now());
    changed('machine');
    res.json({ slots: m.slots, summary: m.summary });
  });
  api.post('/kiosk/maintenance/vend', async (req, res) => {
    const code = String(req.body?.code ?? '');
    if (!db.prepare('SELECT 1 FROM machine_slots WHERE code = ?').get(code)) throw new AppError(`La pista ${code} non esiste`, { code: 'NO_SLOT' });
    res.json(await machineCtl().testVend(code, kioskActor(req)));
  });
  api.post('/kiosk/maintenance/slot-test', (req, res) => {
    if (!app.locals.slotTest) throw new AppError('Macchina non disponibile', { status: 503 });
    res.json(app.locals.slotTest.start(req.body ?? {}, kioskActor(req)));
  });
  api.post('/kiosk/maintenance/slot-test/stop', (req, res) => {
    if (!app.locals.slotTest) throw new AppError('Macchina non disponibile', { status: 503 });
    res.json(app.locals.slotTest.stop(kioskActor(req)));
  });
  // Uscita dal touchscreen: chi è davanti alla macchina può riprendere il gioco (attivarla invece richiede un amministratore).
  api.post('/kiosk/maintenance/exit', (req, res) => {
    if (app.locals.slotTest?.running) app.locals.slotTest.stop(kioskActor(req));
    const m = maintenance.stopMaintenance(db, kioskActor(req), now(), { from: 'touchscreen' });
    changed('maintenance');
    res.json(m);
  });

  // ---------- API di gioco (dispositivo con chiave, oppure operatore autenticato) ----------
  api.post('/play', (req, res) => {
    const isDevice = deviceKeyOk(req, playApiKey);
    if (!isDevice && !req.session?.user) throw new AppError('Non autorizzato', { status: 401, code: 'AUTH' });
    maintenance.assertNotInMaintenance(db, now());
    const r = plays.play(db, { code: req.body.code, source: isDevice ? String(req.body.source ?? 'device').slice(0, 20) : 'operatore' }, now());
    changed('play', r.contestId);
    // Vincita: erogazione automatica in coda (comando Adimac, conferma). L'esito arriva in tempo reale.
    if (r.result === 'win' && ctl) ctl.deliverWin(r.playId).catch((e) => console.error('Erogazione', e));
    res.json(r);
  });
  api.post('/plays/:id/delivery', (req, res, next) => {
    if (!deviceKeyOk(req, playApiKey)) return next();
    const p = plays.setDelivery(db, req.params.id, req.body, 'device', now());
    changed('play', p.contest_id);
    res.json(p);
  });

  // Da qui in poi serve il login.
  api.use(requireUser);

  api.get('/live', live.handler);
  api.post('/auth/password', async (req, res) => {
    await changePassword(db, req.session.user.id, req.body.current, req.body.next);
    res.json({ ok: true });
  });

  api.get('/dashboard', (req, res) => res.json(stats.dashboard(db, now())));

  // ---------- Modalità manutenzione (attivazione riservata agli amministratori) ----------
  const adminOnly = requireAdmin(db);
  api.get('/maintenance', (req, res) => res.json({ ...maintenance.getMaintenance(db, now()), durations: maintenance.DURATIONS }));
  api.post('/maintenance', adminOnly, (req, res) => {
    const m = maintenance.startMaintenance(db, req.body ?? {}, actor(req), now());
    changed('maintenance');
    res.json(m);
  });
  api.delete('/maintenance', adminOnly, (req, res) => {
    if (app.locals.slotTest?.running) app.locals.slotTest.stop(actor(req));
    const m = maintenance.stopMaintenance(db, actor(req), now());
    changed('maintenance');
    res.json(m);
  });

  // ---------- Utenti (solo amministratori) ----------
  api.get('/users', adminOnly, (req, res) => res.json({ users: users.listUsers(db), roles: users.ROLES }));
  api.post('/users', adminOnly, async (req, res) => res.status(201).json(await users.addUser(db, req.body ?? {}, actor(req), now())));
  api.put('/users/:id', adminOnly, async (req, res) => res.json(await users.updateUser(db, req.params.id, req.body ?? {}, actor(req), now())));
  api.delete('/users/:id', adminOnly, (req, res) => {
    users.deleteUser(db, req.params.id, req.session.user.id, actor(req), now());
    res.json({ ok: true });
  });

  // ---------- Monitoraggio remoto (MQTT) ----------
  const tele = () => app.locals.telemetry ?? telemetry;
  api.get('/telemetry', (req, res) => res.json({ config: getTelemetryConfig(db), status: tele()?.info() ?? null }));
  api.put('/telemetry', async (req, res) => {
    const config = saveTelemetryConfig(db, req.body, actor(req), now());
    await tele()?.restart();
    changed('telemetry');
    res.json({ config, status: tele()?.info() ?? null });
  });
  api.post('/telemetry/resync', (req, res) => {
    resetSync(db, actor(req), now());
    tele()?.sync();
    res.json({ ok: true });
  });

  // ---------- Touchscreen: stato e comandi dal gestionale ----------
  api.get('/touchscreen', (req, res) => res.json(app.locals.kioskInfo()));
  api.post('/touchscreen/reload', (req, res) => {
    kioskRev.n++;
    res.json({ ok: true });
  });

  // ---------- Macchina ----------
  api.get('/machine', (req, res) => res.json(machine.getMachine(db)));
  // Premi rimasti in ogni pista: del concorso indicato o di quello in corso.
  api.get('/machine/stock', (req, res) => res.json({ stock: req.query.contest ? slotStock(db, Number(req.query.contest)) : currentSlotStock(db, now()) }));
  api.put('/machine', async (req, res) => {
    const m = machine.updateMachine(db, req.body, actor(req), now());
    if (ctl) await ctl.restart(); // porta o parametri seriali possono essere cambiati
    changed('machine');
    res.json(m);
  });
  api.put('/machine/comm', async (req, res) => {
    const m = machine.updateComm(db, req.body, actor(req), now());
    await machineCtl().restart();
    changed('machine');
    res.json(m);
  });
  // ---------- Prove di gioco: modalità prova e codici di servizio ----------
  api.get('/test-mode', (req, res) => res.json(service.getTestMode(db, now())));
  api.post('/contests/:id/test-mode', (req, res) => {
    const t = service.startTestMode(db, req.params.id, req.body, actor(req), now());
    changed('service', req.params.id);
    res.json(t);
  });
  api.delete('/test-mode', (req, res) => {
    const t = service.stopTestMode(db, actor(req), now());
    changed('service');
    res.json(t);
  });
  api.get('/contests/:id/service', (req, res) =>
    res.json({ batches: service.listServiceBatches(db, Number(req.params.id)), plays: service.listServicePlays(db, req.params.id), outcomes: service.OUTCOMES }),
  );
  api.post('/contests/:id/service/batches', (req, res) => {
    const r = service.createServiceBatch(db, req.params.id, req.body, actor(req), now());
    changed('service', req.params.id);
    res.status(201).json(r);
  });
  api.post('/contests/:id/service/batches/:bid/void', (req, res) => {
    service.voidServiceBatch(db, req.params.id, req.params.bid, actor(req), now());
    changed('service', req.params.id);
    res.json({ ok: true });
  });
  api.delete('/contests/:id/service/batches/:bid', (req, res) => {
    service.deleteServiceBatch(db, req.params.id, req.params.bid, actor(req), now());
    changed('service', req.params.id);
    res.json({ ok: true });
  });

  // ---------- Sistema: riavvio di touchscreen, gestionale, Raspberry ----------
  api.get('/system', async (req, res) => res.json(await system.systemInfo(db, { run: runCommand, app: appInfo, machine: ctl?.status() ?? null })));
  api.post('/system/:action', async (req, res) => {
    const r = await system.systemAction(db, req.params.action, { run: runCommand, machine: ctl?.status() ?? null, actor: actor(req), now: now() });
    changed('event');
    res.json(r);
  });
  api.get('/machine/status', (req, res) => res.json({ status: machineCtl().status(), log: ctl.logBuf.slice(-200) }));
  api.get('/machine/ports', async (req, res) => res.json(await listSerialPorts()));
  api.post('/machine/reconnect', async (req, res) => {
    await machineCtl().restart();
    res.json(ctl.status());
  });
  // Test di laboratorio: erogazione sequenziale delle piste (solo senza concorsi in corso).
  const slotTest = ctl ? new SlotTest({ db, now, ctl, onChange: () => live.emit('slot-test', {}) }) : null;
  app.locals.slotTest = slotTest;
  const needSlotTest = () => {
    if (!slotTest) throw new AppError('Macchina non disponibile', { status: 503 });
    return slotTest;
  };
  api.get('/machine/slot-test', (req, res) => res.json(needSlotTest().info()));
  api.post('/machine/slot-test', (req, res) => res.json(needSlotTest().start(req.body ?? {}, actor(req))));
  api.post('/machine/slot-test/stop', (req, res) => res.json(needSlotTest().stop(actor(req))));

  api.post('/machine/test/vend', async (req, res) => {
    const code = String(req.body.code ?? '');
    if (!db.prepare('SELECT 1 FROM machine_slots WHERE code = ?').get(code)) throw new AppError(`Pista ${code} inesistente`);
    res.json(await machineCtl().testVend(code, actor(req)));
  });

  api.put('/machine/slots', (req, res) => {
    const m = machine.updateSlots(db, req.body.slots, actor(req), now());
    changed('machine');
    res.json(m);
  });

  // ---------- Concorsi ----------
  api.get('/contests', (req, res) => res.json(contests.listContests(db, now())));
  api.post('/contests', (req, res) => {
    const c = contests.createContest(db, req.body, actor(req), now());
    changed('contest', c.id);
    res.status(201).json(c);
  });
  api.get('/contests/:id', (req, res) => res.json(contests.getContest(db, req.params.id, now())));
  api.put('/contests/:id', (req, res) => {
    const c = contests.updateContest(db, req.params.id, req.body, actor(req), now());
    changed('contest', c.id);
    res.json(c);
  });
  // Operazioni straordinarie (ripianifica, azzera, elimina) con codice di controllo.
  const backupDir = backupDirOpt !== undefined ? backupDirOpt : dbFile && dbFile !== ':memory:' ? path.join(path.dirname(dbFile), 'backups') : null;
  api.get('/contests/:id/danger', (req, res) => {
    const { fingerprint, ...imp } = danger.impact(db, req.params.id, now());
    res.json(imp);
  });
  api.post('/contests/:id/danger/:action/challenge', (req, res) => {
    res.json(danger.createChallenge(db, { contestId: req.params.id, action: req.params.action, user: actor(req), options: req.body ?? {}, now: now(), machine: ctl }));
  });
  api.post('/contests/:id/danger/:action/confirm', (req, res) => {
    const r = danger.confirmChallenge(db, { contestId: req.params.id, action: req.params.action, user: actor(req), code: req.body?.code, now: now(), machine: ctl, backupDir });
    for (const f of r.files ?? []) if (mediaDir) fs.rmSync(path.join(mediaDir, path.basename(f)), { force: true });
    changed('contest', req.params.id);
    changed('plan', req.params.id);
    res.json(r);
  });
  api.get('/contests/:id/schedule', (req, res) => res.json(contests.getSchedule(db, contests.getContest(db, req.params.id, now()).id)));
  api.put('/contests/:id/schedule', (req, res) => {
    const s = contests.saveSchedule(db, req.params.id, req.body, actor(req), now());
    changed('contest', req.params.id);
    res.json(s);
  });
  api.get('/contests/:id/events', (req, res) => res.json(contests.listEvents(db, contests.getContest(db, req.params.id, now()).id)));

  // ---------- Piano vincite ----------
  api.get('/contests/:id/plan', (req, res) => res.json(plan.getPlan(db, req.params.id, now())));
  api.put('/contests/:id/plan', (req, res) => {
    const p = plan.savePlanSettings(db, req.params.id, req.body, actor(req), now());
    changed('plan', req.params.id);
    res.json(p);
  });
  api.post('/contests/:id/plan/generate', (req, res) => {
    const p = plan.generatePlan(db, req.params.id, actor(req), now());
    changed('plan', req.params.id);
    res.json(p);
  });
  api.post('/contests/:id/plan/reset', (req, res) => {
    const p = plan.resetPlan(db, req.params.id, actor(req), now());
    changed('plan', req.params.id);
    res.json(p);
  });
  api.get('/contests/:id/moments', (req, res) => res.json(plan.listMoments(db, req.params.id, req.query, now())));
  api.get('/contests/:id/check', (req, res) => res.json(plays.checkNow(db, req.params.id, now())));
  // Simulatore: solo lettura, non tocca giocate, codici, scorte né la macchina.
  api.post('/contests/:id/simulate', (req, res) => res.json(simulator.simulateContest(db, req.params.id, req.body ?? {}, now())));
  api.get('/contests/:id/plan.xlsx', async (req, res) => {
    const c = contests.getContest(db, req.params.id, now());
    const t = now();
    const rows = plan.exportMoments(db, c.id).map((m) => ({
      ...m,
      date: m.win_at.slice(0, 10),
      time: m.win_at.slice(11),
      weekday: WEEKDAYS[new Date(`${m.win_at.slice(0, 10)}T00:00:00Z`).getUTCDay() || 7],
      status: m.play_id ? MOMENT_IT.won : m.win_at <= t ? MOMENT_IT.due : MOMENT_IT.future,
      delivery: DELIVERY_IT[m.delivery] ?? '',
    }));
    await sendXlsx(res, `piano-vincite-${c.code}.xlsx`, [
      {
        name: 'Piano vincite',
        columns: [
          { header: 'N.', key: 'id', width: 8 },
          { header: 'Data', key: 'date', width: 12 },
          { header: 'Giorno', key: 'weekday', width: 12 },
          { header: 'Ora vincente', key: 'time', width: 14 },
          ...(c.prize_mode === 'multi' ? [{ header: 'Premio', key: 'prize', width: 24 }] : []),
          { header: 'Stato', key: 'status', width: 20 },
          { header: 'Assegnato il', key: 'assigned_at', width: 20 },
          { header: 'Giocata', key: 'play_id', width: 10 },
          { header: 'Codice', key: 'code', width: 10, text: true },
          { header: 'Consegna', key: 'delivery', width: 14 },
        ],
        rows,
      },
    ]);
  });

  // ---------- Codici ----------
  api.get('/contests/:id/codes', (req, res) => {
    const c = contests.getContest(db, req.params.id, now());
    res.json({ summary: codes.codesSummary(db, c.id), batches: codes.listBatches(db, c.id), maxBatch: codes.MAX_BATCH });
  });
  api.post('/contests/:id/codes', (req, res) => {
    const b = codes.generateBatch(db, req.params.id, req.body, actor(req), now());
    changed('codes', req.params.id);
    res.status(201).json(b);
  });
  api.get('/contests/:id/codes/lookup', (req, res) => res.json(codes.lookupCode(db, req.params.id, req.query.code)));
  api.post('/contests/:id/codes/batches/:batchId/void', (req, res) => {
    const r = codes.voidBatch(db, req.params.id, req.params.batchId, actor(req), now());
    changed('codes', req.params.id);
    res.json(r);
  });
  api.delete('/contests/:id/codes/batches/:batchId', (req, res) => {
    codes.deleteBatch(db, req.params.id, req.params.batchId, actor(req), now());
    changed('codes', req.params.id);
    res.json({ ok: true });
  });
  api.get('/contests/:id/codes.xlsx', async (req, res) => {
    const batchId = req.query.batch ? Number(req.query.batch) : null;
    const { contest, rows } = codes.exportCodes(db, req.params.id, batchId, actor(req), now());
    changed('codes', contest.id);
    const STATUS = { available: 'Disponibile', used: 'Usato', void: 'Annullato' };
    await sendXlsx(res, `codici-${contest.code}${batchId ? `-lotto${batchId}` : ''}.xlsx`, [
      {
        name: 'Codici',
        columns: [
          { header: 'Codice', key: 'code', width: 12, text: true },
          { header: 'Lotto', key: 'batch', width: 24 },
          { header: 'Stato', key: 'status', width: 14 },
          { header: 'Usato il', key: 'used_at', width: 20 },
        ],
        rows: rows.map((r) => ({ ...r, status: STATUS[r.status] })),
      },
    ]);
  });

  // ---------- Premi e piste ----------
  api.get('/contests/:id/prizes', (req, res) => res.json(prizes.getPrizes(db, req.params.id, now())));
  const prizeRoute = (method, url, fn, status = 200) =>
    api[method](url, (req, res) => {
      const r = fn(req);
      changed('prizes', req.params.id);
      res.status(status).json(r);
    });
  prizeRoute('put', '/contests/:id/prizes/mode', (req) => prizes.setPrizeMode(db, req.params.id, req.body.mode, actor(req), now()));
  prizeRoute('put', '/contests/:id/prizes/slots', (req) =>
    prizes.assignSlots(db, req.params.id, { prizeId: req.body.prizeId ?? null, slotIds: req.body.slotIds }, actor(req), now()),
  );
  prizeRoute('post', '/contests/:id/prizes', (req) => prizes.createPrize(db, req.params.id, req.body, actor(req), now()), 201);
  prizeRoute('put', '/contests/:id/prizes/:prizeId', (req) => prizes.updatePrize(db, req.params.id, req.params.prizeId, req.body, actor(req), now()));
  prizeRoute('delete', '/contests/:id/prizes/:prizeId', (req) => prizes.deletePrize(db, req.params.id, req.params.prizeId, actor(req), now()));

  // ---------- Touchscreen del concorso: copertina e impostazioni ----------
  const needMedia = () => {
    if (!mediaDir) throw new AppError('Cartella dei file multimediali non configurata', { status: 500 });
    return mediaDir;
  };
  api.get('/contests/:id/kiosk', (req, res) => res.json(kiosk.getKioskSettings(db, req.params.id, now())));
  api.put('/contests/:id/kiosk', (req, res) => {
    const r = kiosk.updateKioskSettings(db, req.params.id, req.body, actor(req), now());
    changed('kiosk', req.params.id);
    res.json(r);
  });
  api.put('/contests/:id/kiosk/cover', async (req, res) => {
    const r = await kiosk.saveCover(db, needMedia(), req.params.id, req, actor(req), now());
    changed('kiosk', req.params.id);
    res.json(r);
  });
  api.put('/contests/:id/kiosk/result/:kind', async (req, res) => {
    const r = await kiosk.saveResultVideo(db, needMedia(), req.params.id, req.params.kind, req, actor(req), now());
    changed('kiosk', req.params.id);
    res.json(r);
  });
  api.delete('/contests/:id/kiosk/result/:kind', (req, res) => {
    const r = kiosk.removeResultVideo(db, needMedia(), req.params.id, req.params.kind, actor(req), now());
    changed('kiosk', req.params.id);
    res.json(r);
  });
  api.delete('/contests/:id/kiosk/cover', (req, res) => {
    const r = kiosk.removeCover(db, needMedia(), req.params.id, actor(req), now());
    changed('kiosk', req.params.id);
    res.json(r);
  });

  // ---------- Refill e carichi ----------
  api.get('/contests/:id/refill', (req, res) => res.json(refill.getRefill(db, req.params.id, now())));
  api.put('/contests/:id/refill', (req, res) => {
    const r = refill.saveRefillSettings(db, req.params.id, req.body, actor(req), now());
    changed('refill', req.params.id);
    res.json(r);
  });
  api.post('/contests/:id/stock', (req, res) => {
    const r = refill.addStockLoad(db, req.params.id, req.body, actor(req), now());
    changed('refill', req.params.id);
    res.status(201).json(r);
  });
  api.delete('/contests/:id/stock/:loadId', (req, res) => {
    const r = refill.deleteStockLoad(db, req.params.id, req.params.loadId, actor(req), now());
    changed('refill', req.params.id);
    res.json(r);
  });

  // ---------- Giocate e statistiche ----------
  api.get('/contests/:id/plays', (req, res) => res.json(plays.listPlays(db, contests.getContest(db, req.params.id, now()).id, req.query)));
  api.post('/plays/:id/delivery', (req, res) => {
    const p = plays.setDelivery(db, req.params.id, req.body, actor(req), now());
    changed('play', p.contest_id);
    res.json(p);
  });
  api.get('/contests/:id/plays.xlsx', async (req, res) => {
    const c = contests.getContest(db, req.params.id, now());
    const rows = plays.exportPlays(db, c.id).map((p) => ({
      ...p,
      result: RESULT_IT[p.result],
      reason: p.reason ? (plays.REASONS[p.reason] ?? p.reason) : '',
      delivery: DELIVERY_IT[p.delivery] ?? '',
    }));
    await sendXlsx(res, `giocate-${c.code}.xlsx`, [
      {
        name: 'Giocate',
        columns: [
          { header: 'N.', key: 'id', width: 8 },
          { header: 'Data e ora', key: 'played_at', width: 20 },
          { header: 'Codice', key: 'code', width: 10, text: true },
          { header: 'Esito', key: 'result', width: 12 },
          { header: 'Motivo rifiuto', key: 'reason', width: 34 },
          { header: 'Momento vincente', key: 'win_at', width: 20 },
          ...(c.prize_mode === 'multi' ? [{ header: 'Premio', key: 'prize', width: 24 }] : []),
          { header: 'Consegna', key: 'delivery', width: 14 },
          { header: 'Consegnato il', key: 'delivered_at', width: 20 },
          { header: 'Pista', key: 'slot_code', width: 8, text: true },
          { header: 'Origine', key: 'source', width: 12 },
          { header: 'Note', key: 'note', width: 30 },
        ],
        rows,
      },
    ]);
  });
  api.get('/contests/:id/report.pdf', (req, res) => {
    const c = contests.getContest(db, req.params.id, now());
    const t = now();
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="riepilogo-${c.code.replace(/[^\w.-]/g, '_')}-${t.slice(0, 10)}.pdf"`);
    contestReportPdf(db, c.id, t, res);
  });
  api.get('/contests/:id/stats', (req, res) => res.json(stats.contestStats(db, req.params.id, now())));

  api.use((req, res) => res.status(404).json({ error: 'Risorsa non trovata', code: 'NOT_FOUND' }));
  app.use('/api', api);

  // Copertine del touchscreen: nomi casuali e mai riusati, quindi memorizzabili a lungo dal browser.
  if (mediaDir) app.use('/media', express.static(mediaDir, { index: false, maxAge: '1y', immutable: true, fallthrough: false }));

  // Manuale operativo in PDF (docs/manuale, generato con "npm run manuale").
  app.get('/manuale.pdf', (req, res) => {
    const file = path.resolve(import.meta.dirname, '../../docs/manuale/manuale.pdf');
    if (!fs.existsSync(file)) return res.status(404).type('text').send('Manuale non disponibile: generarlo con "npm run manuale"');
    res.set('Cache-Control', 'no-cache');
    res.sendFile(file);
  });

  // ---------- Frontend React (build di produzione) ----------
  if (webDist && fs.existsSync(path.join(webDist, 'index.html'))) {
    app.use(express.static(webDist, { index: false, maxAge: '1y', immutable: true, setHeaders: noCacheHtml }));
    app.get(['/kiosk', '/kiosk/{*splat}'], (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDist, 'kiosk.html'));
    });
    app.get('/{*splat}', (req, res) => {
      res.setHeader('Cache-Control', 'no-cache');
      res.sendFile(path.join(webDist, 'index.html'));
    });
  } else {
    app.get('/', (req, res) => res.type('text').send('Frontend non compilato: eseguire "npm run build" oppure usare "npm run dev".'));
  }

  // eslint-disable-next-line no-unused-vars
  app.use((err, req, res, next) => {
    if (err instanceof AppError) return res.status(err.status).json({ error: err.message, code: err.code, details: err.details });
    if (err.type === 'entity.parse.failed') return res.status(400).json({ error: 'JSON non valido', code: 'INVALID' });
    if (err.status >= 400 && err.status < 500) return res.status(err.status).json({ error: err.message, code: 'HTTP' }); // es. file non trovato
    console.error(err);
    if (res.headersSent) return res.end();
    res.status(500).json({ error: 'Errore interno del server', code: 'INTERNAL' });
  });

  return app;
}

function noCacheHtml(res, file) {
  if (file.endsWith('.html')) res.setHeader('Cache-Control', 'no-cache');
}

export { STATUS_IT };
