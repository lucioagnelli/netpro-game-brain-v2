import { useEffect, useState } from 'react';

/**
 * Eventi della comunicazione con la macchina (traffico seriale, stato della porta):
 * non ricaricano dati, vengono passati ai componenti che li ascoltano.
 */
export const machineBus = new EventTarget();

export function useMachineEvents(handler) {
  useEffect(() => {
    const fn = (e) => handler(e.type, e.detail);
    const types = ['machine-log', 'machine-status'];
    for (const t of types) machineBus.addEventListener(t, fn);
    return () => types.forEach((t) => machineBus.removeEventListener(t, fn));
  }, [handler]);
}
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
    let es = null;
    let timer = null;
    const pending = new Set();
    // Raggruppa le modifiche ravvicinate (es. molte giocate al secondo) in un solo aggiornamento.
    const flush = () => {
      timer = null;
      for (const k of pending) qc.invalidateQueries({ queryKey: JSON.parse(k) });
      pending.clear();
    };
    const onMessage = (ev) => {
      const msg = JSON.parse(ev.data);
      if (msg.type?.startsWith('machine-')) {
        machineBus.dispatchEvent(new CustomEvent(msg.type, { detail: msg }));
        return;
      }
      if (msg.type === 'maintenance') {
        for (const k of [['maintenance'], ['touchscreen'], ['slot-test'], ['dashboard']]) pending.add(JSON.stringify(k));
        if (!timer) timer = setTimeout(flush, 100);
        return;
      }
      if (msg.type === 'slot-test' || msg.type === 'kiosk-screen') {
        pending.add(JSON.stringify([msg.type === 'kiosk-screen' ? 'touchscreen' : msg.type]));
        if (!timer) timer = setTimeout(flush, 100);
        return;
      }
      if (msg.type === 'telemetry') {
        pending.add(JSON.stringify(['telemetry']));
        if (!timer) timer = setTimeout(flush, 250);
        return;
      }
      pending.add(JSON.stringify(['dashboard']));
      if (msg.type === 'service') pending.add(JSON.stringify(['test-mode']));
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
    const open = () => {
      if (es) return;
      es = new EventSource('/api/live');
      es.onopen = () => setConnected(true);
      es.onerror = () => setConnected(false);
      es.onmessage = onMessage;
    };
    const close = () => {
      es?.close();
      es = null;
      setConnected(false);
    };
    // Il browser conserva le pagine lasciate (cache avanti/indietro) con le connessioni ancora aperte:
    // dopo 6 connessioni verso lo stesso server le nuove richieste restano bloccate. Si chiude la
    // connessione quando la pagina viene lasciata e si riapre (ricaricando i dati) quando torna visibile.
    const onHide = () => close();
    const onShow = (e) => {
      open();
      if (e.persisted) qc.invalidateQueries();
    };
    window.addEventListener('pagehide', onHide);
    window.addEventListener('pageshow', onShow);
    open();
    return () => {
      window.removeEventListener('pagehide', onHide);
      window.removeEventListener('pageshow', onShow);
      close();
      if (timer) clearTimeout(timer);
    };
  }, [enabled, qc]);

  return connected;
}
