import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const ROOT = path.resolve(import.meta.dirname, '../..');
const ENV_FILE = path.join(ROOT, '.env');

// Al primo avvio crea .env con segreti casuali (leggibile solo dal proprietario).
if (!fs.existsSync(ENV_FILE)) {
  const rnd = () => crypto.randomBytes(32).toString('base64url');
  fs.writeFileSync(
    ENV_FILE,
    [
      '# NetworkPro Game Brain - configurazione locale (non versionare)',
      'PORT=8080',
      'HOST=0.0.0.0',
      'DB_FILE=data/npgb.sqlite',
      `SESSION_SECRET=${rnd()}`,
      '# Chiave per le API di gioco del touchscreen / servizio macchina (header X-Api-Key)',
      `PLAY_API_KEY=${rnd()}`,
      '# Impostare a true solo se il gestionale è servito in HTTPS',
      'SECURE_COOKIES=false',
      '',
    ].join('\n'),
    { mode: 0o600 },
  );
}
process.loadEnvFile(ENV_FILE);

export const config = {
  port: Number(process.env.PORT || 8080),
  host: process.env.HOST || '0.0.0.0',
  dbFile: path.resolve(ROOT, process.env.DB_FILE || 'data/npgb.sqlite'),
  sessionSecret: process.env.SESSION_SECRET,
  playApiKey: process.env.PLAY_API_KEY,
  secureCookies: process.env.SECURE_COOKIES === 'true',
  webDist: path.join(ROOT, 'web/dist'),
  // Copertine dei concorsi per il touchscreen, accanto al database.
  mediaDir: path.join(path.dirname(path.resolve(ROOT, process.env.DB_FILE || 'data/npgb.sqlite')), 'media'),
};
if (!config.sessionSecret || config.sessionSecret.length < 32) throw new Error('SESSION_SECRET mancante o troppo corto in .env');
