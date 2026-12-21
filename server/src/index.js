import fs from 'node:fs';
import path from 'node:path';
import { config, ROOT } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { MachineController } from './machine/controller.js';
import { nowLocal } from './time.js';
import { startClockWatch } from './services/kiosk.js';
import { Telemetry } from './telemetry/publisher.js';

/** Versione dell'applicazione e commit git installato (per il monitoraggio remoto). */
function appInfo() {
  const version = JSON.parse(fs.readFileSync(path.join(ROOT, 'server/package.json'), 'utf8')).version ?? '0';
  let commit = null;
  try {
    const head = fs.readFileSync(path.join(ROOT, '.git/HEAD'), 'utf8').trim();
    commit = head.startsWith('ref: ') ? fs.readFileSync(path.join(ROOT, '.git', head.slice(5)), 'utf8').trim() : head;
  } catch {
    /* non è una copia git */
  }
  return { name: 'netpro-game-brain', version, commit: commit?.slice(0, 7) ?? null, started_at: nowLocal() };
}

const APP = { ...appInfo(), port: config.port };
const db = openDb(config.dbFile);
const machine = new MachineController({ db, now: nowLocal });
await machine.start().catch((e) => console.error('Avvio comunicazione macchina:', e.message));
const app = createApp({ db, ...config, machine, clockOk: startClockWatch(), appInfo: APP });

const telemetry = new Telemetry({ db, now: nowLocal, machine, kiosk: () => app.locals.kioskInfo(), app: APP, dataDir: path.dirname(config.dbFile) });
app.locals.telemetry = telemetry;
app.locals.live.subscribe((type) => telemetry.notify(type));
telemetry.on('status', () => app.locals.live.emit('telemetry'));
try {
  telemetry.start();
} catch (e) {
  console.error('Avvio monitoraggio remoto:', e.message);
}

const server = app.listen(config.port, config.host, () => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  console.log(`NetworkPro Game Brain in ascolto su http://${config.host}:${config.port} (database ${config.dbFile})`);
  if (users === 0) console.log('Nessun utente: crearne uno con  npm run user -- <nome>');
});

async function shutdown() {
  app.locals.live.close();
  await telemetry.stop().catch(() => {});
  await machine.stop().catch(() => {});
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
