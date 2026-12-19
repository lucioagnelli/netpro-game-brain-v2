import { config } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';
import { MachineController } from './machine/controller.js';
import { nowLocal } from './time.js';
import { startClockWatch } from './services/kiosk.js';

const db = openDb(config.dbFile);
const machine = new MachineController({ db, now: nowLocal });
await machine.start().catch((e) => console.error('Avvio comunicazione macchina:', e.message));
const app = createApp({ db, ...config, machine, clockOk: startClockWatch() });
const server = app.listen(config.port, config.host, () => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  console.log(`NetworkPro Game Brain in ascolto su http://${config.host}:${config.port} (database ${config.dbFile})`);
  if (users === 0) console.log('Nessun utente: crearne uno con  npm run user -- <nome>');
});

async function shutdown() {
  app.locals.live.close();
  await machine.stop().catch(() => {});
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
