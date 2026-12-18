// Protocolli seriali, ricavati dagli script testati sulla macchina (NPGB/mainstart.py e NPGB/main.py).
//
// ADIMAC (vending) - 9600 baud, 8 bit, nessuna parità, 2 bit di stop (8N2)
//   Erogazione: 3 byte  0x00 0x21 <selezione in BCD>   es. pista 38 -> 00 21 38
//   Conferma attesa dopo l'erogazione: aa 30 aa   (nello script originale la lettura era commentata:
//   va verificata sul campo, per questo la conferma è configurabile)
//
// ARDUINO (pulsante e striscia LED) - 9600 baud, messaggi di un carattere
//   riceve 'B' -> pulsante premuto
//   invia  'L' -> avvia l'effetto LED
//   riceve 'E' -> effetto LED terminato (solo dopo si eroga)

export const ADIMAC_VEND = [0x00, 0x21];
export const ADIMAC_ACK = Buffer.from([0xaa, 0x30, 0xaa]);

export const ARDUINO = { BUTTON: 'B', LED_START: 'L', LED_END: 'E' };

/** Codice selezione (1-2 cifre) -> byte BCD: '38' -> 0x38, '7' -> 0x07. */
export function toBcd(code) {
  const s = String(code ?? '').trim();
  if (!/^\d{1,2}$/.test(s)) throw new Error(`Selezione "${s}" non valida: la Adimac accetta codici da 0 a 99`);
  const n = Number(s);
  return ((Math.floor(n / 10) << 4) | n % 10) & 0xff;
}

/** Comando di erogazione per una pista. */
export function encodeVend(code) {
  return Buffer.from([...ADIMAC_VEND, toBcd(code)]);
}

/** Decodifica un comando di erogazione (usato dal simulatore e nei log). */
export function decodeVend(buf) {
  if (buf.length !== 3 || buf[0] !== 0x00 || buf[1] !== 0x21) return null;
  const hi = buf[2] >> 4;
  const lo = buf[2] & 0x0f;
  if (hi > 9 || lo > 9) return null;
  return String(hi * 10 + lo).padStart(2, '0');
}

export const hex = (buf) => [...buf].map((b) => b.toString(16).padStart(2, '0')).join(' ');

/** Visualizza i caratteri dell'Arduino rendendo visibili gli a capo. */
export const ascii = (buf) => buf.toString('latin1').replace(/\r/g, '\\r').replace(/\n/g, '\\n');
