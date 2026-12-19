import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import './kiosk.css';

// Blocca menu del tocco prolungato, zoom con i gesti e trascinamenti.
for (const ev of ['contextmenu', 'gesturestart', 'dragstart']) window.addEventListener(ev, (e) => e.preventDefault());

/**
 * Schermo del touchscreen. Per ora mostra lo stato del sistema in attesa dell'applicazione di gioco
 * (fase 3). Se il server non risponde riprova da solo: nessuna pagina di errore del browser.
 */
function Kiosk() {
  const [now, setNow] = useState(new Date());
  const [server, setServer] = useState(null);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    let stop = false;
    const check = async () => {
      try {
        const r = await fetch('/api/health', { cache: 'no-store' });
        if (!stop) setServer(r.ok ? await r.json() : false);
      } catch {
        if (!stop) setServer(false);
      }
    };
    check();
    const t = setInterval(check, 5000);
    return () => {
      stop = true;
      clearInterval(t);
    };
  }, []);

  return (
    <div className="k-wait">
      <div className="k-clock">{now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</div>
      <h1>NetworkPro Game Brain</h1>
      <p>{server === null ? 'Avvio in corso…' : server ? 'Touchscreen in preparazione' : 'Collegamento al sistema in corso…'}</p>
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Kiosk />
  </StrictMode>,
);
