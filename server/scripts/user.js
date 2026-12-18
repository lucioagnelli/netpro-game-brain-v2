// Crea un utente o ne reimposta la password:  npm run user -- <nome>
import readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { config } from '../src/config.js';
import { openDb } from '../src/db.js';
import { createUser } from '../src/auth.js';
import { nowLocal } from '../src/time.js';

const username = process.argv[2];
if (!username) {
  console.error('Uso: npm run user -- <nome utente>');
  process.exit(1);
}
let password = process.env.NPGB_PASSWORD;
if (!password) {
  const rl = readline.createInterface({ input: stdin, output: stdout, terminal: true });
  // Nasconde i caratteri digitati.
  rl._writeToOutput = (s) => rl.output.write(s.includes('\n') ? '\n' : rl.line.length ? '' : s);
  password = await rl.question('Password (min 8 caratteri): ');
  const again = await rl.question('Ripeti la password: ');
  rl.close();
  if (password !== again) {
    console.error('Le password non coincidono');
    process.exit(1);
  }
}
const db = openDb(config.dbFile);
try {
  const r = await createUser(db, username, password, nowLocal());
  console.log(r.created ? `Utente "${r.username}" creato.` : `Password di "${r.username}" aggiornata.`);
} catch (e) {
  console.error(e.message);
  process.exit(1);
} finally {
  db.close();
}
