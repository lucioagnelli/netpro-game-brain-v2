import { useEffect, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';

/**
 * Collegamento in tempo reale (Server-Sent Events). Quando il server segnala una modifica
 * (giocata, piano, codici...) vengono ricaricati solo i dati interessati.
 * EventSource si riconnette da solo se la connessione cade.
 */
export function useLive(enabled) {
  const qc = useQueryClient();
  const [connected, setConnected] = useState(false);

  useEffect(() => {
    if (!enabled) return undefined;
    const es = new EventSource('/api/live');
    let timer = null;
    const pending = new Set();
    // Raggruppa le modifiche ravvicinate (es. molte giocate al secondo) in un solo aggiornamento.
    const flush = () => {
      timer = null;
      for (const k of pending) qc.invalidateQueries({ queryKey: JSON.parse(k) });
      pending.clear();
    };
    es.onopen = () => setConnected(true);
    es.onerror = () => setConnected(false);
    es.onmessage = (ev) => {
      const msg = JSON.parse(ev.data);
      pending.add(JSON.stringify(['dashboard']));
      if (msg.type === 'machine') {
        // La capienza della macchina cambia le previsioni di refill di tutti i concorsi.
        pending.add(JSON.stringify(['machine']));
        pending.add(JSON.stringify(['contest']));
      } else {
        pending.add(JSON.stringify(['contests']));
        if (msg.contestId != null) pending.add(JSON.stringify(['contest', String(msg.contestId)]));
      }
      if (!timer) timer = setTimeout(flush, 250);
    };
    return () => {
      es.close();
      if (timer) clearTimeout(timer);
      setConnected(false);
    };
  }, [enabled, qc]);

  return connected;
}
