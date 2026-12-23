import { StrictMode, useCallback, useEffect, useRef, useState } from 'react';
import { createRoot } from 'react-dom/client';
import Maintenance from './Maintenance.jsx';
import './kiosk.css';

// Blocca menu del tocco prolungato, zoom con i gesti e trascinamenti.
for (const ev of ['contextmenu', 'gesturestart', 'dragstart']) window.addEventListener(ev, (e) => e.preventDefault());

const W = 1080;
const H = 1920;
const SUSPENSE_MS = 3200; // attesa prima dell'esito
const ENTRY_TIMEOUT_MS = 3 * 60_000; // senza inserimento si torna alla copertina
const LOSE_MS = 7000;
const WIN_DONE_MS = 9000; // dopo l'erogazione
const ERROR_MS = 60_000;
const VIDEO_MAX_MS = 65_000; // un video di esito non può tenere occupato lo schermo oltre questo tempo
const AFTER_VIDEO_MS = 2500; // dopo la fine del video di vincita (premio già erogato)
const VIDEO_START_MS = 1500; // se il video di esito non parte entro questo tempo si usa la schermata generata
const POLL_MS = 5000;

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function call(path, body) {
  const res = await fetch(path, {
    method: body ? 'POST' : 'GET',
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15_000),
  });
  const data = await res.json().catch(() => null);
  if (!res.ok) throw Object.assign(new Error(data?.error ?? `HTTP ${res.status}`), { status: res.status, body: data });
  return data;
}

/** Il touchscreen è progettato a 1080×1920: in un browser di prova viene scalato mantenendo le proporzioni. */
function useStage() {
  const get = () => {
    const s = Math.min(window.innerWidth / W, window.innerHeight / H);
    return { s, x: (window.innerWidth - W * s) / 2, y: (window.innerHeight - H * s) / 2 };
  };
  const [st, set] = useState(get);
  useEffect(() => {
    const on = () => set(get());
    window.addEventListener('resize', on);
    return () => window.removeEventListener('resize', on);
  }, []);
  return st;
}

function Kiosk() {
  const stage = useStage();
  const [state, setState] = useState(null); // stato dal server
  const [screen, setScreen] = useState({ name: 'boot' });
  const [code, setCode] = useState('');
  const firstRev = useRef(null);
  const screenRef = useRef(screen);
  screenRef.current = screen;

  const go = useCallback((name, data = {}) => setScreen({ name, ...data, at: Date.now() }), []);
  const toCover = useCallback(() => {
    setCode('');
    go('cover');
  }, [go]);

  // ---------- Stato dal server, ogni 5 secondi ----------
  const refresh = useCallback(async () => {
    const idle = ['boot', 'cover', 'offline'].includes(screenRef.current.name);
    try {
      const cur0 = screenRef.current;
      const q = new URLSearchParams({ screen: cur0.name, ...(cur0.delivery ? { delivery: cur0.delivery } : {}) });
      const st = await call(`/api/kiosk/state?${q}`);
      if (firstRev.current == null) firstRev.current = st.rev;
      // Server riavviato o "Ricarica schermo" dal gestionale: si ricarica, ma mai durante una giocata.
      if (st.rev !== firstRev.current && idle) return window.location.reload();
      setState(st);
      const cur = screenRef.current.name;
      if (st.maintenance) {
        // Manutenzione: la giocata in corso si conclude, poi il touchscreen passa alla manutenzione.
        if (!['checking', 'win', 'error', 'maintenance'].includes(cur)) {
          setCode('');
          go('maintenance');
        }
      } else if (!st.ready && ['boot', 'cover', 'entry', 'offline', 'maintenance'].includes(cur)) {
        if (cur !== 'offline' || screenRef.current.message !== st.message) go('offline', { message: st.message });
      } else if (st.ready && ['boot', 'offline', 'maintenance'].includes(cur)) toCover();
    } catch (e) {
      const message = e.status === 403 ? e.message : 'Collegamento al sistema in corso…';
      if (idle && screenRef.current.message !== message) go('offline', { message, forbidden: e.status === 403 });
    }
  }, [go, toCover]);

  useEffect(() => {
    refresh();
    const t = setInterval(refresh, POLL_MS);
    return () => clearInterval(t);
  }, [refresh]);

  // ---------- Pagina attuale verso il server (per gestionale e monitoraggio), mai il codice digitato ----------
  const videoOf = (name) => (name === 'win' ? state?.contest?.win : name === 'lose' ? state?.contest?.lose : null);
  // Lettori dei video di esito: sempre montati e già caricati, riusati a ogni giocata.
  const winVideo = useRef(null);
  const loseVideo = useRef(null);
  /** Avvia il video di esito (ancora nascosto): true appena sta davvero riproducendo, false se non parte in tempo. */
  const startVideo = (kind) =>
    new Promise((resolve) => {
      const v = (kind === 'win' ? winVideo : loseVideo).current;
      if (!v || !videoOf(kind)) return resolve(false);
      let done = false;
      const finish = (ok) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        v.removeEventListener('playing', onPlaying);
        if (!ok) v.pause();
        resolve(ok);
      };
      const onPlaying = () => finish(true);
      const timer = setTimeout(() => finish(false), VIDEO_START_MS);
      v.addEventListener('playing', onPlaying);
      try {
        v.currentTime = 0;
      } catch {
        /* video non ancora caricato */
      }
      v.play().catch(() => finish(false));
    });
  useEffect(() => {
    const detail = screen.name === 'offline' ? screen.message : screen.name === 'error' ? screen.kind : screen.name === 'maintenance' ? screen.tab : undefined;
    const body = { name: screen.name, delivery: screen.delivery, detail, video: !!videoOf(screen.name) && !screen.videoFailed };
    call('/api/kiosk/screen', body).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen.name, screen.delivery, screen.message, screen.kind, screen.videoFailed, screen.tab]);
  const onMaintenanceTab = useCallback((tab) => setScreen((s) => (s.name === 'maintenance' && s.tab !== tab ? { ...s, tab } : s)), []);
  const exitMaintenance = async () => {
    await call('/api/kiosk/maintenance/exit', {}).catch(() => {});
    await refresh();
  };

  // Cursore nascosto solo sul touchscreen vero (non nel browser di prova).
  useEffect(() => {
    document.body.classList.toggle('k-local', !!state?.local);
  }, [state?.local]);

  // ---------- Timer delle schermate ----------
  useEffect(() => {
    const withVideo = (screen.name === 'win' || screen.name === 'lose') && !!videoOf(screen.name) && !screen.videoFailed;
    if (withVideo) {
      // Video di esito: si torna alla copertina a fine video (vincita: anche a premio erogato).
      const ended = screen.videoEnded || Date.now() - screen.at > VIDEO_MAX_MS;
      if (screen.name === 'lose') {
        const t = setTimeout(toCover, ended ? 0 : Math.max(0, VIDEO_MAX_MS - (Date.now() - screen.at)));
        return () => clearTimeout(t);
      }
      if (screen.delivery === 'delivered') {
        const t = setTimeout(toCover, ended ? AFTER_VIDEO_MS : Math.max(0, VIDEO_MAX_MS - (Date.now() - screen.at)));
        return () => clearTimeout(t);
      }
      return undefined;
    }
    const after = { entry: ENTRY_TIMEOUT_MS, invalid: ENTRY_TIMEOUT_MS, lose: LOSE_MS, error: ERROR_MS }[screen.name];
    if (screen.name === 'win' && screen.delivery === 'delivered') {
      const t = setTimeout(toCover, WIN_DONE_MS);
      return () => clearTimeout(t);
    }
    if (screen.name === 'locked') {
      const t = setTimeout(toCover, screen.seconds * 1000);
      return () => clearTimeout(t);
    }
    if (!after) return undefined;
    const t = setTimeout(toCover, after);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [screen, code, toCover, state?.contest?.win?.url, state?.contest?.lose?.url]); // `code`: ogni tasto premuto fa ripartire i 3 minuti

  // ---------- Erogazione: si segue lo stato della consegna ----------
  useEffect(() => {
    if (screen.name !== 'win' || screen.delivery !== 'pending') return undefined;
    let stop = false;
    (async () => {
      const deadline = screen.started + (state?.delivery_timeout_s ?? 45) * 1000;
      while (!stop) {
        try {
          const d = await call(`/api/kiosk/plays/${screen.playId}`);
          if (stop) return;
          if (d.delivery === 'delivered') return setScreen((s) => ({ ...s, delivery: 'delivered' }));
          if (d.delivery === 'failed') return go('error', { kind: 'delivery', playId: screen.playId });
        } catch {
          /* rete momentaneamente assente: si riprova fino alla scadenza */
        }
        if (Date.now() > deadline) return go('error', { kind: 'delivery', playId: screen.playId });
        await sleep(600);
      }
    })();
    return () => {
      stop = true;
    };
  }, [screen.name, screen.delivery, screen.playId, screen.started, state?.delivery_timeout_s, go]);

  // ---------- Giocata ----------
  const submit = async () => {
    if (code.length !== 6 || screenRef.current.name !== 'entry') return;
    return runPlay(code);
  };

  /** Giocata: con il codice inserito, oppure (concorso senza codici) con un tocco dello schermo. */
  const runPlay = async (entered) => {
    const started = Date.now();
    go('checking');
    let r = null;
    let err = null;
    try {
      r = await call('/api/kiosk/play', entered ? { code: entered } : { touch: true });
    } catch (e) {
      err = e;
    }
    await sleep(Math.max(0, SUSPENSE_MS - (Date.now() - started)));
    setCode('');
    if (err?.status === 429) return go('locked', { seconds: err.body?.seconds ?? 60, pause: err.body?.code === 'PLAY_PAUSE' });
    if (err?.status === 409) {
      go('offline', { message: err.message });
      return refresh();
    }
    if (err) return go('error', { kind: 'generic' });
    if (r.result === 'invalid') return r.locked ? go('locked', { seconds: r.locked }) : go('invalid', { entered });
    // Il video parte mentre è ancora visibile l'attesa: l'esito compare solo quando il video è già in riproduzione.
    const kind = r.result === 'lose' ? 'lose' : 'win';
    const videoOk = videoOf(kind) ? await startVideo(kind) : false;
    if (kind === 'lose') return go('lose', { videoFailed: !videoOk });
    go('win', { playId: r.playId, prize: r.prize, delivery: 'pending', started, videoFailed: !videoOk });
  };

  // Anche in modalità prova la giocata segue il concorso: con un tocco se il concorso non usa codici.
  const touchPlay = state?.contest && state.contest.use_codes === false;
  const tapCover = () => {
    if (!state?.ready || screenRef.current.name !== 'cover') return;
    if (touchPlay) return runPlay(null);
    if (state.locked) return go('locked', { seconds: state.locked });
    setCode('');
    go('entry');
  };

  const contest = state?.contest;
  return (
    <div className="k-viewport">
      <div className="k-stage" style={{ transform: `translate(${stage.x}px, ${stage.y}px) scale(${stage.s})` }}>
        <Cover contest={contest} active={screen.name === 'cover'} onTap={tapCover} />
        {screen.name === 'boot' && <Wait text="Avvio in corso…" />}
        {screen.name === 'offline' && <Offline message={screen.message} forbidden={screen.forbidden} />}
        {screen.name === 'entry' && <Entry contest={contest} code={code} setCode={setCode} onPlay={submit} onExit={toCover} />}
        {screen.name === 'checking' && <Checking />}
        {screen.name === 'invalid' && <Invalid entered={screen.entered} onRetry={() => go('entry')} />}
        {screen.name === 'locked' && <Locked seconds={screen.seconds} at={screen.at} pause={screen.pause} />}
        <OutcomeVideo
          vref={loseVideo}
          url={contest?.lose?.url}
          show={screen.name === 'lose' && !screen.videoFailed}
          onEnded={() => setScreen((s) => (s.name === 'lose' ? { ...s, videoEnded: true } : s))}
        />
        <OutcomeVideo
          vref={winVideo}
          url={contest?.win?.url}
          show={screen.name === 'win' && !screen.videoFailed}
          onEnded={() => setScreen((s) => (s.name === 'win' ? { ...s, videoEnded: true } : s))}
        >
          {screen.name === 'win' && (
            <div className="k-video-band">
              {contest?.prize_mode === 'multi' && screen.prize && <div className="k-video-prize">Hai vinto «{screen.prize}»</div>}
              <div className="k-video-status">{screen.delivery === 'delivered' ? 'Ritira il tuo premio ↓' : 'Il premio sta per essere erogato…'}</div>
            </div>
          )}
        </OutcomeVideo>
        {screen.name === 'lose' && (screen.videoFailed || !contest?.lose) && <Lose onTap={toCover} />}
        {screen.name === 'win' && (screen.videoFailed || !contest?.win) && (
          <Win multi={contest?.prize_mode === 'multi'} prize={screen.prize} delivered={screen.delivery === 'delivered'} />
        )}
        {screen.name === 'error' && <ErrorScreen kind={screen.kind} playId={screen.playId} />}
        {screen.name === 'maintenance' && state?.maintenance && <Maintenance call={call} info={state.maintenance} onTab={onMaintenanceTab} onExit={exitMaintenance} />}
        {state?.test && screen.name !== 'maintenance' && (
          <div className="k-test">
            MODALITÀ PROVA<span>giocate non valide per il concorso · fino alle {state.test.until.slice(11, 16)}</span>
          </div>
        )}
      </div>
    </div>
  );
}

/** Copertina: video in loop (o immagine) caricata dal gestionale; senza file, una grafica di base. */
function Cover({ contest, active, onTap }) {
  const video = useRef(null);
  const [failed, setFailed] = useState(false);
  const cover = contest?.cover;
  useEffect(() => setFailed(false), [cover?.url]);
  useEffect(() => {
    const v = video.current;
    if (!v) return;
    if (active) v.play().catch(() => {});
    else v.pause();
  }, [active, cover?.url]);
  return (
    <div className={`k-screen k-cover ${active ? '' : 'k-hidden'}`} onPointerDown={active ? onTap : undefined}>
      {cover && !failed ? (
        cover.type === 'video' ? (
          <video ref={video} key={cover.url} className="k-media" src={cover.url} muted loop playsInline autoPlay preload="auto" onError={() => setFailed(true)} />
        ) : (
          <img className="k-media" src={cover.url} alt="" onError={() => setFailed(true)} />
        )
      ) : (
        <div className="k-cover-default">
          <div className="k-cover-title">{contest?.name}</div>
          <div className="k-cover-venue">{contest?.venue}</div>
        </div>
      )}
      {(contest?.invite || !cover || failed) && <div className="k-invite">Tocca lo schermo per giocare</div>}
    </div>
  );
}

function Wait({ text }) {
  return (
    <div className="k-screen k-center k-dark">
      <div className="k-sub">{text}</div>
    </div>
  );
}

function Clock() {
  const [now, setNow] = useState(new Date());
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  return <div className="k-clock">{now.toLocaleTimeString('it-IT', { hour: '2-digit', minute: '2-digit' })}</div>;
}

function Offline({ message, forbidden }) {
  return (
    <div className="k-screen k-center k-dark">
      <Clock />
      <div className="k-title">{forbidden ? 'Accesso non consentito' : 'Gioco momentaneamente non disponibile'}</div>
      <div className="k-note">{message}</div>
      {forbidden && (
        <a className="k-link" href="/">
          Apri il gestionale
        </a>
      )}
    </div>
  );
}

const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'clear'];

function Entry({ contest, code, setCode, onPlay, onExit }) {
  const press = (k) => (e) => {
    e.preventDefault();
    if (k === 'del') setCode((c) => c.slice(0, -1));
    else if (k === 'clear') {
      if (!code) onExit();
      else setCode('');
    } else setCode((c) => (c.length < 6 ? c + k : c));
  };
  const ready = code.length === 6;
  return (
    <div className="k-screen k-entry">
      <div className="k-entry-top">
        <div className="k-contest">{contest?.name}</div>
        <div className="k-title">Inserisci il codice di gioco</div>
      </div>
      <div className="k-code">
        {Array.from({ length: 6 }, (_, i) => (
          <div key={i} className={`k-digit ${i === code.length ? 'k-digit-next' : ''} ${code[i] ? 'k-digit-full' : ''}`}>
            {code[i] ?? ''}
          </div>
        ))}
      </div>
      <div className="k-keypad">
        {KEYS.map((k) => (
          <button key={k} type="button" className={`k-key ${k.length > 1 ? 'k-key-fn' : ''}`} onPointerDown={press(k)}>
            {k === 'del' ? (
              <>
                <span className="k-key-icon">⌫</span>
                <span>Cancella</span>
              </>
            ) : k === 'clear' ? (
              <>
                <span className="k-key-icon">✕</span>
                <span>Annulla</span>
              </>
            ) : (
              k
            )}
          </button>
        ))}
      </div>
      <button
        type="button"
        className={`k-play ${ready ? '' : 'k-play-off'}`}
        onPointerDown={(e) => {
          e.preventDefault();
          if (ready) onPlay();
        }}
      >
        GIOCA
      </button>
    </div>
  );
}

/** Attesa prima dell'esito: un cerchio che si completa, nessun elemento che richiami slot o giochi d'azzardo. */
function Checking() {
  return (
    <div className="k-screen k-center k-dark">
      <svg className="k-ring" viewBox="0 0 200 200" width="360" height="360">
        <circle cx="100" cy="100" r="86" className="k-ring-bg" />
        <circle cx="100" cy="100" r="86" className="k-ring-fg" style={{ animationDuration: `${SUSPENSE_MS}ms` }} />
      </svg>
      <div className="k-title">Verifica della giocata</div>
      <div className="k-sub">Attendi qualche istante…</div>
    </div>
  );
}

function Invalid({ entered, onRetry }) {
  return (
    <div className="k-screen k-center k-dark">
      <div className="k-badge k-badge-warn">!</div>
      <div className="k-title">Codice non valido</div>
      <div className="k-sub">
        Rileggi il codice e riprova:
        <br />
        potresti averlo inserito in modo sbagliato.
      </div>
      <div className="k-entered">
        Hai inserito <span>{entered}</span>
      </div>
      <button
        type="button"
        className="k-play"
        onPointerDown={(e) => {
          e.preventDefault();
          onRetry();
        }}
      >
        RIPROVA
      </button>
    </div>
  );
}

function Locked({ seconds, at, pause }) {
  const [left, setLeft] = useState(seconds);
  useEffect(() => {
    const t = setInterval(() => setLeft(Math.max(0, seconds - Math.floor((Date.now() - at) / 1000))), 250);
    return () => clearInterval(t);
  }, [seconds, at]);
  if (pause) {
    return (
      <div className="k-screen k-center k-dark">
        <div className="k-title">Un attimo di pazienza</div>
        <div className="k-sub">
          Potrai giocare di nuovo tra <b>{left}</b> secondi
        </div>
      </div>
    );
  }
  return (
    <div className="k-screen k-center k-dark">
      <div className="k-badge k-badge-warn">!</div>
      <div className="k-title">Troppi codici non validi</div>
      <div className="k-sub">
        Puoi riprovare tra <b>{left}</b> secondi
        <br />
        oppure rivolgerti al personale.
      </div>
    </div>
  );
}

/** Video di esito caricato dal gestionale (con audio: il giocatore ha appena toccato lo schermo). */
/**
 * Lettore di un video di esito: resta montato e caricato (nessun nuovo caricamento a ogni giocata) ed è
 * visibile solo durante la sua schermata. Quando la schermata finisce torna all'inizio, in pausa.
 */
function OutcomeVideo({ vref, url, show, onEnded, children }) {
  useEffect(() => {
    const v = vref.current;
    if (!v || show) return;
    v.pause();
    try {
      v.currentTime = 0;
    } catch {
      /* video non ancora caricato */
    }
  }, [show, vref, url]);
  if (!url) return null;
  return (
    <div className={`k-screen k-result-video${show ? '' : ' k-hidden'}`} aria-hidden={!show}>
      <video ref={vref} className="k-media" src={url} preload="auto" playsInline onEnded={onEnded} />
      {show && children}
    </div>
  );
}

function Lose({ onTap }) {
  return (
    <div className="k-screen k-center k-lose" onPointerDown={onTap}>
      <div className="k-big">NON HAI VINTO</div>
      <div className="k-big k-big-accent">RITENTA</div>
      <div className="k-sub">Grazie per aver partecipato</div>
    </div>
  );
}

function Win({ multi, prize, delivered }) {
  return (
    <div className="k-screen k-center k-win">
      <Confetti />
      <div className="k-congrats">CONGRATULAZIONI</div>
      <div className="k-big">HAI VINTO</div>
      {multi && prize && <div className="k-prize">«{prize}»</div>}
      {delivered ? (
        <div className="k-pickup">
          <div className="k-sub">Ritira il tuo premio</div>
          <div className="k-arrow">↓</div>
        </div>
      ) : (
        <div className="k-pickup">
          <div className="k-sub">Il premio sta per essere erogato…</div>
          <div className="k-dots">
            <span />
            <span />
            <span />
          </div>
        </div>
      )}
    </div>
  );
}

function Confetti() {
  const [pieces] = useState(() =>
    Array.from({ length: 70 }, (_, i) => ({
      left: Math.random() * 100,
      delay: Math.random() * 4,
      dur: 4 + Math.random() * 3,
      color: ['#ffd43b', '#ff6b6b', '#4dabf7', '#69db7c', '#f783ac', '#ffffff'][i % 6],
      size: 14 + Math.random() * 16,
      rot: Math.random() * 360,
    })),
  );
  return (
    <div className="k-confetti">
      {pieces.map((p, i) => (
        <i
          key={i}
          style={{
            left: `${p.left}%`,
            width: p.size,
            height: p.size * 0.5,
            background: p.color,
            animationDelay: `${p.delay}s`,
            animationDuration: `${p.dur}s`,
            rotate: `${p.rot}deg`,
          }}
        />
      ))}
    </div>
  );
}

function ErrorScreen({ kind, playId }) {
  return (
    <div className="k-screen k-center k-dark">
      <div className="k-badge k-badge-error">!</div>
      <div className="k-title k-title-wrap">
        {kind === 'delivery' ? 'Si è verificato un problema di erogazione, rivolgersi al personale' : 'Si è verificato un problema, rivolgersi al personale'}
      </div>
      {playId && <div className="k-note">Giocata n. {playId}</div>}
    </div>
  );
}

createRoot(document.getElementById('root')).render(
  <StrictMode>
    <Kiosk />
  </StrictMode>,
);
