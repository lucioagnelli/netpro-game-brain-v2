import { config } from './config.js';
import { openDb } from './db.js';
import { createApp } from './app.js';

const db = openDb(config.dbFile);
const app = createApp({ db, ...config });
const server = app.listen(config.port, config.host, () => {
  const users = db.prepare('SELECT COUNT(*) AS n FROM users').get().n;
  console.log(`NetworkPro Game Brain in ascolto su http://${config.host}:${config.port} (database ${config.dbFile})`);
  if (users === 0) console.log('Nessun utente: crearne uno con  npm run user -- <nome>');
});

function shutdown() {
  app.locals.live.close();
  server.close(() => {
    db.close();
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 3000).unref();
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
