import crypto from 'node:crypto';

/**
 * Firma dei messaggi inviati al monitoraggio (identica a netpro-game-brain-monitor/server/src/mqtt/signature.js).
 * Il broker è condiviso (una sola credenziale per tutte le macchine), quindi l'autenticità di ogni
 * messaggio è garantita da una chiave segreta per macchina, nota solo alla macchina e al monitoraggio:
 *   payload = <HMAC-SHA256 in esadecimale di "topic\ncontenuto"> "\n" <contenuto JSON>
 * Includere il topic impedisce di riusare un messaggio firmato su un altro topic o per un'altra macchina.
 */
export function signPayload(key, topic, body) {
  const sig = crypto.createHmac('sha256', key).update(`${topic}\n${body}`).digest('hex');
  return `${sig}\n${body}`;
}

/** Restituisce il contenuto se la firma è valida, altrimenti null. */
export function verifyPayload(key, topic, payload) {
  const buf = Buffer.isBuffer(payload) ? payload : Buffer.from(payload);
  if (!key || buf.length < 66 || buf[64] !== 0x0a) return null;
  const sig = buf.subarray(0, 64).toString('latin1');
  const body = buf.subarray(65).toString('utf8');
  const expected = crypto.createHmac('sha256', key).update(`${topic}\n${body}`).digest('hex');
  if (!/^[0-9a-f]{64}$/.test(sig) || !crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expected))) return null;
  return body;
}
