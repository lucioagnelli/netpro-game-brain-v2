import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { execFileSync } from 'node:child_process';
import { openDb } from '../src/db.js';
import { createApp } from '../src/app.js';
import { createUser } from '../src/auth.js';
import { getMachine, updateComm } from '../src/services/machine.js';
import { createContest } from '../src/services/contests.js';
import { generatePlan } from '../src/services/plan.js';
import { generateBatch } from '../src/services/codes.js';
import { createKioskGuard } from '../src/services/kiosk.js';
import { simulatedAdimac } from '../src/machine/transports.js';
import { MachineController } from '../src/machine/controller.js';

const T0 = '2027-01-01 08:00:00';
const LATE = '2027-01-10 19:59:00'; // tutti i momenti vincenti sono scaduti
let clock = T0;
let clockOk = true;
let db, ctl, server, base, mediaDir, contest, codes;
let cookie = '';

before(async () => {
  db = openDb(':memory:');
  await createUser(db, 'admin', 'password123', T0);
  getMachine(db);
  updateComm(db, { driver: 'simulator', ack_mode: 'log', ack_timeout_ms: 300 }, 'test', T0);
  contest = createContest(db, { name: 'Kiosk', venue: 'Centro', start_date: '2027-01-04', end_date: '2027-01-10', total_prizes: 2 }, 'test', T0);
  generateBatch(db, contest.id, { quantity: 20 }, 'test', T0);
  codes = db.prepare('SELECT code FROM codes').all().map((r) => r.code);
  ctl = new MachineController({ db, now: () => clock, factories: { simAdimac: () => simulatedAdimac({ vendMs: 20 }) } });
  await ctl.start();
  mediaDir = fs.mkdtempSync(path.join(os.tmpdir(), 'npgb-media-'));
  const app = createApp({
    db,
    sessionSecret: 's'.repeat(40),
    playApiKey: 'k'.repeat(40),
    mediaDir,
    now: () => clock,
    machine: ctl,
    clockOk: () => clockOk,
    kioskGuard: createKioskGuard({ maxFails: 3, lockMs: 60_000 }),
  });
  server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});
after(async () => {
  server.close();
  await ctl.stop();
  fs.rmSync(mediaDir, { recursive: true, force: true });
});

async function call(method, url, body, headers = {}) {
  const raw = Buffer.isBuffer(body);
  const res = await fetch(base + url, {
    method,
    headers: { ...(raw ? {} : { 'content-type': 'application/json' }), cookie, ...headers },
    body: body == null ? undefined : raw ? body : JSON.stringify(body),
  });
  const set = res.headers.getSetCookie();
  if (set.length) cookie = set.map((c) => c.split(';')[0]).join('; ');
  const type = res.headers.get('content-type') ?? '';
  return { status: res.status, type, body: type.includes('json') ? await res.json() : Buffer.from(await res.arrayBuffer()) };
}

/** PNG valida 108×192 (proporzioni dello schermo verticale), generata senza dipendenze. */
function png(w = 108, h = 192) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => {
    let c = 0xffffffff;
    for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4);
    c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8;
  ihdr[9] = 2;
  const rows = Buffer.alloc((w * 3 + 1) * h, 0x40);
  for (let y = 0; y < h; y++) rows[y * (w * 3 + 1)] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

test('stato del touchscreen: fuori servizio finché manca qualcosa', async () => {
  let st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, false);
  assert.equal(st.reason, 'NO_CONTEST');
  assert.equal(st.local, true);

  clock = '2027-01-05 10:00:00';
  st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.reason, 'NO_PLAN');
  assert.equal(st.contest.name, 'Kiosk');

  generatePlan(db, contest.id, 'test', T0);
  clockOk = false;
  st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.reason, 'CLOCK');
  const refused = await call('POST', '/api/kiosk/play', { code: codes[0] });
  assert.equal(refused.status, 409);
  assert.equal(refused.body.code, 'CLOCK');

  clockOk = true;
  st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.ready, true);
  assert.equal(st.contest.cover, null);
  assert.equal(st.contest.invite, true);
});

test('giocata dal touchscreen: codice bruciato, vincita erogata, codici errati e blocco', async () => {
  clock = LATE;
  const win = (await call('POST', '/api/kiosk/play', { code: codes[0] })).body;
  assert.equal(win.result, 'win');
  assert.equal(win.prize, null); // premio unico: nessun nome
  let d;
  for (let i = 0; i < 50; i++) {
    d = (await call('GET', `/api/kiosk/plays/${win.playId}`)).body;
    if (d.delivery !== 'pending') break;
    await new Promise((r) => setTimeout(r, 20));
  }
  assert.equal(d.delivery, 'delivered');
  assert.ok(d.slot);
  assert.equal(db.prepare('SELECT source FROM plays WHERE id = ?').get(win.playId).source, 'touchscreen');

  // Lo stesso codice di nuovo: "non valido", come un codice inesistente.
  assert.deepEqual((await call('POST', '/api/kiosk/play', { code: codes[0] })).body, { result: 'invalid', locked: 0 });
  assert.equal((await call('POST', '/api/kiosk/play', { code: '000000' })).body.result, 'invalid');
  const third = (await call('POST', '/api/kiosk/play', { code: '000001' })).body;
  assert.equal(third.locked, 60);
  const blocked = await call('POST', '/api/kiosk/play', { code: codes[1] });
  assert.equal(blocked.status, 429);
  assert.equal(blocked.body.code, 'LOCKED');
  assert.equal((await call('GET', '/api/kiosk/state')).body.locked, 60);
  assert.ok(db.prepare("SELECT 1 FROM events WHERE type = 'kiosk.locked'").get());
  // Il codice non è stato toccato durante il blocco.
  assert.equal(db.prepare('SELECT status FROM codes WHERE code = ?').get(codes[1]).status, 'available');
});

test('copertina: caricamento, servizio, sostituzione e rimozione', async () => {
  assert.equal((await call('PUT', `/api/contests/${contest.id}/kiosk/cover`, png(), { 'content-type': 'image/png' })).status, 401);
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });

  const bad = await call('PUT', `/api/contests/${contest.id}/kiosk/cover`, Buffer.from('ciao'), { 'content-type': 'application/pdf' });
  assert.equal(bad.status, 415);
  const fake = await call('PUT', `/api/contests/${contest.id}/kiosk/cover`, Buffer.from('non è un video'), { 'content-type': 'video/mp4' });
  assert.equal(fake.status, 400);
  assert.equal(fs.readdirSync(mediaDir).length, 0); // niente file temporanei lasciati

  const up = await call('PUT', `/api/contests/${contest.id}/kiosk/cover`, png(), { 'content-type': 'image/png', 'x-file-name': encodeURIComponent('Natale è qui.png') });
  assert.equal(up.status, 200);
  assert.equal(up.body.cover.type, 'image');
  assert.equal(up.body.cover.name, 'Natale è qui.png');
  if (up.body.cover.info.probed) {
    assert.equal(up.body.cover.info.width, 108);
    assert.deepEqual(up.body.cover.info.warnings, []);
  }
  const st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.contest.cover.url, up.body.cover.url);
  const file = await call('GET', up.body.cover.url);
  assert.equal(file.status, 200);
  assert.equal(file.body.subarray(1, 4).toString(), 'PNG');

  const wide = await call('PUT', `/api/contests/${contest.id}/kiosk/cover`, png(192, 108), { 'content-type': 'image/png' });
  if (wide.body.cover.info.probed) assert.match(wide.body.cover.info.warnings[0], /orizzontale/);
  assert.equal((await call('GET', up.body.cover.url)).status, 404); // la vecchia copertina è stata cancellata
  assert.equal(fs.readdirSync(mediaDir).length, 1);

  const off = await call('PUT', `/api/contests/${contest.id}/kiosk`, { invite: false });
  assert.equal(off.body.invite, false);
  const del = await call('DELETE', `/api/contests/${contest.id}/kiosk/cover`);
  assert.equal(del.body.cover, null);
  assert.equal(fs.readdirSync(mediaDir).length, 0);

  const ts = (await call('GET', '/api/touchscreen')).body;
  assert.equal(ts.ready, true);
  assert.ok(ts.last_seen);
  assert.equal((await call('POST', '/api/touchscreen/reload')).status, 200);
  assert.match((await call('GET', '/api/kiosk/state')).body.rev, /\.1$/);
});

/** Breve video MP4 H.264 verticale generato con ffmpeg (null se ffmpeg non è installato). */
function mp4(seconds = 2) {
  const out = path.join(os.tmpdir(), `npgb-test-${process.pid}-${seconds}.mp4`);
  try {
    execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'lavfi', '-i', `color=c=red:s=108x192:d=${seconds}`, '-c:v', 'libx264', '-pix_fmt', 'yuv420p', out]);
    const b = fs.readFileSync(out);
    fs.rmSync(out, { force: true });
    return b;
  } catch {
    return null;
  }
}

test('schermate di esito: generate o video caricato; il touchscreen riceve il video', async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  const k = `/api/contests/${contest.id}/kiosk`;
  let s = (await call('GET', k)).body;
  assert.equal(s.win.mode, 'generated');
  assert.equal(s.lose.mode, 'generated');
  // Video senza file: rifiutato.
  assert.equal((await call('PUT', k, { win_mode: 'video' })).status, 400);
  // Solo video.
  assert.equal((await call('PUT', `${k}/result/win`, png(), { 'content-type': 'image/png' })).status, 415);
  const video = mp4();
  if (!video) return; // ffmpeg non disponibile: il resto richiede un video vero
  const up = await call('PUT', `${k}/result/win`, video, { 'content-type': 'video/mp4', 'x-file-name': 'vittoria.mp4' });
  assert.equal(up.status, 200, JSON.stringify(up.body));
  assert.equal(up.body.win.mode, 'video');
  assert.equal(up.body.win.video.name, 'vittoria.mp4');
  let st = (await call('GET', '/api/kiosk/state')).body;
  assert.equal(st.contest.win.url, up.body.win.video.url);
  assert.equal(st.contest.lose, null);
  // Torna alla schermata generata senza perdere il video, poi di nuovo al video.
  assert.equal((await call('PUT', k, { win_mode: 'generated' })).body.win.mode, 'generated');
  assert.equal((await call('GET', '/api/kiosk/state')).body.contest.win, null);
  assert.equal((await call('PUT', k, { win_mode: 'video' })).body.win.mode, 'video');
  // Rimozione: file cancellato, schermata generata.
  const del = await call('DELETE', `${k}/result/win`);
  assert.equal(del.body.win.mode, 'generated');
  assert.equal(del.body.win.video, null);
  assert.equal((await call('GET', up.body.win.video.url)).status, 404);
  // Video troppo lungo.
  const long = mp4(61);
  if (long) assert.match((await call('PUT', `${k}/result/lose`, long, { 'content-type': 'video/mp4' })).body.error, /troppo lungo/);
});

test('pagina attuale del touchscreen: segnalata dallo schermo, visibile nel gestionale', async () => {
  await call('POST', '/api/auth/login', { username: 'admin', password: 'password123' });
  await call('POST', '/api/kiosk/screen', { name: 'entry' });
  let ts = (await call('GET', '/api/touchscreen')).body;
  assert.equal(ts.screen.name, 'entry');
  await call('POST', '/api/kiosk/screen', { name: 'win', delivery: 'pending', code: '123456' });
  ts = (await call('GET', '/api/touchscreen')).body;
  assert.deepEqual([ts.screen.name, ts.screen.detail], ['win', 'pending']);
  assert.ok(!JSON.stringify(ts.screen).includes('123456')); // mai il codice digitato
  await call('POST', '/api/kiosk/screen', { name: 'qualcosa' }); // pagina sconosciuta: ignorata
  assert.equal((await call('GET', '/api/touchscreen')).body.screen.name, 'win');
  await call('GET', '/api/kiosk/state?screen=cover');
  assert.equal((await call('GET', '/api/touchscreen')).body.screen.name, 'cover');
});
