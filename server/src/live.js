// Aggiornamenti in tempo reale verso il browser con Server-Sent Events.
// Il server invia solo "cosa è cambiato" ({type, contestId}); il client ricarica i dati interessati.

export function createLiveHub() {
  const clients = new Set();
  const listeners = new Set();

  function handler(req, res) {
    res.writeHead(200, {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.write('retry: 3000\n\n');
    clients.add(res);
    const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
    req.on('close', () => {
      clearInterval(ping);
      clients.delete(res);
    });
  }

  function emit(type, data = {}) {
    const msg = `data: ${JSON.stringify({ type, ...data, at: Date.now() })}\n\n`;
    for (const res of clients) res.write(msg);
    for (const fn of listeners) fn(type, data);
  }

  /** Ascolto delle modifiche lato server (es. invio al monitoraggio remoto). */
  function subscribe(fn) {
    listeners.add(fn);
    return () => listeners.delete(fn);
  }

  function close() {
    for (const res of clients) res.end();
    clients.clear();
  }

  return { handler, emit, close, subscribe, get size() { return clients.size; } };
}
