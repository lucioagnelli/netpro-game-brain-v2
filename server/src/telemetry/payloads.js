// Messaggi MQTT verso il monitoraggio remoto (protocollo npgb/v1, vedi docs/MQTT.md).
import fs from 'node:fs';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { listContests, activeContest } from '../services/contests.js';
import { currentSlotStock } from '../services/slotstock.js';
import { contestStats } from '../services/stats.js';
import { getRefill } from '../services/refill.js';
import { getPrizes } from '../services/prizes.js';
import { getMachine } from '../services/machine.js';

export const PROTOCOL = 1;
export const BATCH = 200;

/** Temperatura della CPU del Raspberry (°C), se disponibile. */
function cpuTemp() {
  try {
    return Math.round(Number(fs.readFileSync('/sys/class/thermal/thermal_zone0/temp', 'utf8')) / 100) / 10;
  } catch {
    return null;
  }
}

/**
 * Stato di alimentazione e temperatura del Raspberry (vcgencmd get_throttled), letto al massimo ogni 30 s.
 * Bit 0 sottotensione ora, 1 frequenza limitata, 2 rallentato, 3 limite di temperatura;
 * bit 16-19 gli stessi eventi avvenuti dall'accensione. null se non disponibile.
 */
let throttledCache = { at: 0, value: null };
function throttled() {
  if (Date.now() - throttledCache.at < 30_000) return throttledCache.value;
  let value = null;
  try {
    const out = execFileSync('vcgencmd', ['get_throttled'], { timeout: 2000, encoding: 'utf8' });
    const m = /throttled=(0x[0-9a-f]+)/i.exec(out);
    if (m) value = parseInt(m[1], 16);
  } catch {
    /* non è un Raspberry o vcgencmd non disponibile */
  }
  throttledCache = { at: Date.now(), value };
  return value;
}

function system(dataDir) {
  let disk = null;
  try {
    const s = fs.statfsSync(dataDir);
    disk = { total: s.blocks * s.bsize, free: s.bavail * s.bsize };
  } catch {
    /* non disponibile */
  }
  const ips = Object.entries(os.networkInterfaces())
    .flatMap(([name, list]) => (list ?? []).filter((a) => !a.internal && a.family === 'IPv4').map((a) => `${name} ${a.address}`));
  return {
    hostname: os.hostname(),
    uptime_s: Math.round(os.uptime()),
    load: os.loadavg().map((n) => Math.round(n * 100) / 100),
    mem_total: os.totalmem(),
    mem_free: os.freemem(),
    disk_total: disk?.total ?? null,
    disk_free: disk?.free ?? null,
    cpu_temp: cpuTemp(),
    throttled: throttled(),
    ips,
  };
}

const contestRef = (c) =>
  c ? { code: c.code, name: c.name, venue: c.venue, city: c.city, status: c.status, start_date: c.start_date, end_date: c.end_date, prize_mode: c.prize_mode, use_codes: c.use_codes !== false && c.use_codes !== 0 } : null;

const visit = (v) =>
  v ? { at: v.trigger_at, by: v.deadline_at, urgent: !!v.urgent, stock_before: v.stock_before, quantity: v.quantity, prize: v.prize ?? null } : null;

/** Riepilogo della scorta per il messaggio di stato (premio unico: macchina; premi per pista: totale). */
function stockSummary(db, contestId, now) {
  try {
    const r = getRefill(db, contestId, now);
    return {
      stock: r.stock,
      capacity: r.machine.capacity,
      tracked: !!r.tracked,
      next_visit: visit(r.next_visit),
      refill_count: r.refill_count ?? 0,
      warnings: r.warnings?.length ?? 0,
    };
  } catch {
    return null;
  }
}

/** Stato periodico della macchina. */
export function statusPayload({ db, now, machine, kiosk, app, dataDir, pending }) {
  const t = now();
  const m = getMachine(db);
  const c = activeContest(db, t);
  const today = c
    ? db
        .prepare(
          `SELECT COALESCE(SUM(result != 'rejected'), 0) AS plays, COALESCE(SUM(result = 'win'), 0) AS wins,
                  COALESCE(SUM(result = 'rejected'), 0) AS rejected, COALESCE(SUM(delivery = 'failed'), 0) AS failed,
                  COALESCE(SUM(delivery = 'pending'), 0) AS pending
             FROM plays WHERE contest_id = ? AND substr(played_at, 1, 10) = ?`,
        )
        .get(c.id, t.slice(0, 10))
    : null;
  const k = kiosk?.() ?? null;
  return {
    v: PROTOCOL,
    ts: t,
    app,
    machine: {
      name: m.name,
      serial: m.serial_number,
      model: m.model,
      rows: m.rows,
      cols: m.cols,
      slots_enabled: m.slots.filter((s) => s.enabled).length,
      capacity: m.slots.filter((s) => s.enabled).reduce((n, s) => n + s.capacity, 0),
    },
    comm: machine ? (({ driver, status, error, path, busy, queue, last_vend }) => ({ driver, status, error, path, busy, queue, last_vend }))(machine.status()) : null,
    kiosk: k ? { ready: k.ready, reason: k.reason, message: k.message, last_seen: k.last_seen, locked: k.locked, test: k.test ?? null, maintenance: k.maintenance ?? null, screen: k.screen ?? null, remote_screen: k.remote_screen ?? null } : null,
    clock_synced: k ? k.reason !== 'CLOCK' : null,
    contest: contestRef(c),
    today: today ? { ...today } : null,
    stock: c ? stockSummary(db, c.id, t) : null,
    system: system(dataDir),
    sync: pending,
  };
}

/** Elenco dei concorsi della macchina. */
export function contestsPayload(db, now) {
  return {
    v: PROTOCOL,
    ts: now(),
    contests: listContests(db, now()).map((c) => ({
      ...contestRef(c),
      total_prizes: c.total_prizes,
      plays: c.plays,
      wins: c.wins,
      moments: c.moments,
      codes: c.codes,
      plan_generated_at: c.plan_generated_at,
    })),
  };
}

/** Statistiche complete di un concorso: le stesse della scheda Statistiche, più premi e refill. */
export function statsPayload(db, contestId, now) {
  const t = now();
  const s = contestStats(db, contestId, t);
  let prizes = null;
  try {
    const p = getPrizes(db, contestId, t);
    prizes = { mode: p.mode, total: p.total, prizes: p.prizes.map((z) => ({ name: z.name, quantity: z.quantity, won: z.won, capacity: z.capacity, slots: z.enabled_slots })) };
  } catch {
    /* premi non disponibili */
  }
  let refill = null;
  try {
    const r = getRefill(db, contestId, t);
    refill = {
      settings: r.settings,
      tracked: !!r.tracked,
      stock: r.stock,
      capacity: r.machine.capacity,
      dispensed: r.dispensed,
      to_dispense: r.to_dispense,
      refill_count: r.refill_count ?? 0,
      refill_pieces: r.refill_pieces ?? 0,
      next_visit: visit(r.next_visit),
      visits: (r.visits ?? []).slice(0, 50).map(visit),
      groups: (r.groups ?? []).map((g) => ({ prize: g.prize.name, stock: g.stock, capacity: g.capacity, refill_count: g.refill_count, next_visit: visit(g.next_visit) })),
      timeline: r.timeline ?? [],
      warnings: r.warnings ?? [],
    };
  } catch {
    /* previsione non disponibile */
  }
  const { contest, ...rest } = s;
  return { v: PROTOCOL, ts: t, contest: { ...contestRef(contest), total_prizes: contest.total_prizes }, ...rest, prizes, refill };
}

/** Giocate nuove o modificate dopo il cursore (al massimo BATCH). */
export function playsBatch(db, afterSeq) {
  const rows = db
    .prepare(
      `SELECT p.id, p.sync_seq, c.code AS contest, p.played_at, p.code, p.result, p.reason, z.name AS prize, m.win_at,
              p.delivery, p.delivered_at, p.slot_code AS slot, p.source, p.note
         FROM plays p JOIN contests c ON c.id = p.contest_id
         LEFT JOIN winning_moments m ON m.id = p.moment_id LEFT JOIN prizes z ON z.id = m.prize_id
        WHERE p.sync_seq > ? ORDER BY p.sync_seq LIMIT ?`,
    )
    .all(afterSeq, BATCH);
  return { rows, last: rows.length ? rows.at(-1).sync_seq : afterSeq };
}

/** Eventi del registro operazioni dopo il cursore (al massimo BATCH). */
export function eventsBatch(db, afterId) {
  const rows = db
    .prepare(
      `SELECT e.id, e.at, e.level, e.type, e.actor, COALESCE(c.code, json_extract(e.data, '$.code')) AS contest, e.message
         FROM events e LEFT JOIN contests c ON c.id = e.contest_id WHERE e.id > ? ORDER BY e.id LIMIT ?`,
    )
    .all(afterId, BATCH);
  return { rows, last: rows.length ? rows.at(-1).id : afterId };
}

export function pendingCounts(db, t) {
  return {
    plays: db.prepare('SELECT COUNT(*) AS n FROM plays WHERE sync_seq > ?').get(t.plays_seq).n,
    events: db.prepare('SELECT COUNT(*) AS n FROM events WHERE id > ?').get(t.events_id).n,
  };
}

/**
 * Piste della macchina con i premi rimasti (concorso in corso). Senza concorso in corso si invia
 * solo la disposizione delle piste (stock null).
 */
export function slotsPayload(db, now) {
  const st = currentSlotStock(db, now());
  const m = getMachine(db);
  const byId = new Map((st?.slots ?? []).map((x) => [x.id, x]));
  return {
    v: 1,
    ts: now(),
    contest: st ? { code: st.contest.code, name: st.contest.name } : null,
    rows: m.rows,
    cols: m.cols,
    tracked: st?.tracked ?? false,
    untracked: st?.untracked ?? 0,
    totals: st?.totals ?? null,
    slots: m.slots.map((s) => {
      const x = byId.get(s.id);
      return { r: s.row_idx, c: s.col_idx, code: s.code, cap: s.capacity, on: s.enabled, used: x?.used ?? false, stock: x?.stock ?? null, prize: x?.prize?.name ?? null, color: x?.prize?.color ?? null };
    }),
  };
}
