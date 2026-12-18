import { EventEmitter } from 'node:events';
import { ADIMAC_ACK, ARDUINO, decodeVend } from './protocol.js';

/**
 * Proprietà isOpen calcolata a ogni lettura. (Object.assign copierebbe solo il valore iniziale
 * di un getter, quindi va definita a parte.)
 */
function isOpenProp(read) {
  return { isOpen: { get: read, enumerable: true } };
}

function withProps(target, methods, props) {
  return Object.defineProperties(Object.assign(target, methods), props);
}

/**
 * Un "trasporto" è un canale a byte verso un dispositivo:
 *   open(), write(buf), close(), isOpen, eventi 'data' (Buffer), 'close', 'error'.
 * Ci sono due implementazioni: porta seriale reale e simulatore.
 */

export async function serialTransport({ path, baudRate, dataBits = 8, parity = 'none', stopBits = 1 }) {
  const { SerialPort } = await import('serialport');
  const ee = new EventEmitter();
  const port = new SerialPort({ path, baudRate, dataBits, parity, stopBits, autoOpen: false });
  // Con Node 26 su Raspberry la lettura di serialport, dopo il segnale "dati pronti", resta ferma finché
  // un altro evento non risveglia il ciclo di Node (verificato con porte virtuali socat). Un timer leggero
  // mentre la porta è aperta garantisce che i byte in arrivo siano letti entro pochi millisecondi.
  let tick = null;
  port.on('open', () => {
    tick = setInterval(() => {}, 20);
    tick.unref();
  });
  port.on('data', (d) => ee.emit('data', d));
  port.on('close', () => {
    clearInterval(tick);
    ee.emit('close');
  });
  port.on('error', (e) => ee.emit('error', e));
  return withProps(ee, {
    kind: 'serial',
    path,
    open: () => new Promise((res, rej) => port.open((e) => (e ? rej(e) : res()))),
    write: (buf) => new Promise((res, rej) => port.write(buf, (e) => (e ? rej(e) : port.drain((e2) => (e2 ? rej(e2) : res()))))),
    close: () => new Promise((res) => (port.isOpen ? port.close(() => res()) : res())),
  }, isOpenProp(() => port.isOpen));
}

export async function listSerialPorts() {
  try {
    const { SerialPort } = await import('serialport');
    return (await SerialPort.list()).map((p) => ({ path: p.path, manufacturer: p.manufacturer ?? '', serialNumber: p.serialNumber ?? '' }));
  } catch {
    return [];
  }
}

/**
 * Adimac simulata: accetta solo comandi 00 21 <BCD> e risponde 'aa 30 aa' dopo `vendMs`.
 * `options.ack = false` simula una macchina che non invia la conferma.
 */
export function simulatedAdimac(options = {}) {
  const ee = new EventEmitter();
  let open = false;
  const opts = { vendMs: 800, ack: true, ...options };
  return withProps(ee, {
    kind: 'simulator',
    path: 'simulatore Adimac',
    options: opts,
    vends: [],
    async open() {
      open = true;
    },
    async write(buf) {
      if (!open) throw new Error('Porta chiusa');
      const sel = decodeVend(buf);
      if (sel == null) return; // comando sconosciuto: la macchina non risponde
      this.vends.push(sel);
      if (opts.ack) setTimeout(() => open && ee.emit('data', Buffer.from(ADIMAC_ACK)), opts.vendMs);
    },
    async close() {
      open = false;
      ee.emit('close');
    },
  }, isOpenProp(() => open));
}

/** Arduino simulato: a 'L' risponde 'E' dopo `fxMs`; press() simula il pulsante. */
export function simulatedArduino(options = {}) {
  const ee = new EventEmitter();
  let open = false;
  const opts = { fxMs: 1500, ...options };
  return withProps(ee, {
    kind: 'simulator',
    path: 'simulatore Arduino',
    options: opts,
    async open() {
      open = true;
    },
    async write(buf) {
      if (!open) throw new Error('Porta chiusa');
      if (buf.toString('latin1').includes(ARDUINO.LED_START)) {
        setTimeout(() => open && ee.emit('data', Buffer.from(`${ARDUINO.LED_END}\r\n`)), opts.fxMs);
      }
    },
    press() {
      if (open) ee.emit('data', Buffer.from(`${ARDUINO.BUTTON}\r\n`));
    },
    async close() {
      open = false;
      ee.emit('close');
    },
  }, isOpenProp(() => open));
}
