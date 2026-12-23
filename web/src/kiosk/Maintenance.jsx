import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import MachineFrontView from '../components/MachineFrontView.jsx';

/*
 * Modalità manutenzione del touchscreen (attivata da un amministratore dal gestionale).
 * Il gioco è sospeso e il concorso non viene toccato: le erogazioni di manutenzione non sono giocate
 * e non cambiano le scorte. Quattro funzioni: test delle piste, impostazione delle piste, giacenze,
 * selezione manuale.
 */

export const TABS = [
  { key: 'test', label: 'Test delle piste' },
  { key: 'slots', label: 'Impostazione piste' },
  { key: 'stock', label: 'Giacenze' },
  { key: 'manual', label: 'Selezione manuale' },
];

const CAPACITIES = [4, 5, 6, 8, 10, 12, 15, 20];

export default function Maintenance({ call, info, onTab, onExit }) {
  const [tab, setTab] = useState('test');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [confirmExit, setConfirmExit] = useState(false);
  const running = data?.slot_test?.run?.status === 'running';

  const load = useCallback(async () => {
    try {
      setData(await call('/api/kiosk/maintenance'));
      setError(null);
    } catch (e) {
      setError(e.message);
    }
  }, [call]);

  useEffect(() => {
    load();
    const t = setInterval(load, running ? 1000 : 4000);
    return () => clearInterval(t);
  }, [load, running]);

  useEffect(() => onTab(TABS.find((t) => t.key === tab).label), [tab, onTab]);

  const until = info?.until;
  return (
    <div className="k-screen km">
      <div className="km-head">
        <div>
          <div className="km-title">MANUTENZIONE</div>
          <div className="km-sub">
            Gioco sospeso · {data?.machine?.name ?? 'Macchina'} · {until ? `fino alle ${until.slice(11, 16)}` : 'senza scadenza'}
            {info?.by ? ` · attivata da ${info.by}` : ''}
          </div>
        </div>
        <button type="button" className="km-exit" onPointerDown={tap(() => setConfirmExit(true))}>
          Esci
        </button>
      </div>
      {data?.status?.driver === 'simulator' && (
        <div className="km-sim">
          MACCHINA SIMULATA: le erogazioni non muovono la macchina. Per erogare davvero, nel gestionale: Macchina → Comunicazione → modalità «Porta seriale».
        </div>
      )}
      {data?.status?.driver === 'none' && (
        <div className="km-sim">COMUNICAZIONE DISATTIVATA: nessun comando arriva alla macchina. Attivala dal gestionale (Macchina → Comunicazione).</div>
      )}
      <div className="km-tabs">
        {TABS.map((t) => (
          <button key={t.key} type="button" className={`km-tab ${tab === t.key ? 'km-tab-on' : ''}`} onPointerDown={tap(() => setTab(t.key))}>
            {t.label}
          </button>
        ))}
      </div>
      <div className="km-body">
        {!data ? (
          <div className="km-wait">{error ?? 'Caricamento…'}</div>
        ) : (
          <>
            {tab === 'test' && <TestTab call={call} data={data} reload={load} />}
            {tab === 'slots' && <SlotsTab call={call} data={data} reload={load} />}
            {tab === 'stock' && <StockTab data={data} />}
            {tab === 'manual' && <ManualTab call={call} data={data} />}
          </>
        )}
      </div>
      {confirmExit && (
        <div className="km-modal">
          <div className="km-modal-box">
            <div className="km-modal-title">Uscire dalla manutenzione?</div>
            <div className="km-modal-text">{running ? 'Il test delle piste in corso verrà interrotto. ' : ''}Il touchscreen torna al gioco.</div>
            <div className="km-row">
              <button type="button" className="km-btn km-btn-ghost" onPointerDown={tap(() => setConfirmExit(false))}>
                Annulla
              </button>
              <button
                type="button"
                className="km-btn km-btn-primary"
                onPointerDown={tap(async () => {
                  setConfirmExit(false);
                  await onExit();
                })}
              >
                Esci e riprendi il gioco
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

/** Gestore per onPointerDown: niente click ritardati né doppi tocchi. */
function tap(fn) {
  return (e) => {
    e.preventDefault();
    fn(e);
  };
}

/**
 * Disegno della macchina con selezione delle piste: tocco per selezionare o deselezionare,
 * trascinamento per selezionarne più insieme (il primo tocco decide se si seleziona o si toglie).
 */
function SelectableMachine({ data, selected, setSelected, mode, highlight, width, slots }) {
  const drag = useRef(null);
  const slotAt = (e) => document.elementFromPoint(e.clientX, e.clientY)?.closest?.('[data-slot]')?.getAttribute('data-slot') ?? null;
  const apply = (code) => {
    if (!code || !drag.current || drag.current.seen.has(code)) return;
    drag.current.seen.add(code);
    const add = drag.current.add;
    setSelected((s) => {
      const n = new Set(s);
      if (add) n.add(code);
      else n.delete(code);
      return n;
    });
  };
  return (
    <MachineFrontView
      rows={data.machine.rows}
      cols={data.machine.cols}
      slots={slots ?? data.machine.slots}
      kiosk={{ screen: { name: 'maintenance' } }}
      mode={mode}
      selected={selected}
      highlight={highlight}
      className="km-machine"
      style={{ width }}
      onPointerDown={(e) => {
        const code = slotAt(e);
        if (!code) return;
        e.preventDefault();
        drag.current = { add: !selected.has(code), seen: new Set() };
        apply(code);
      }}
      onPointerMove={(e) => drag.current && apply(slotAt(e))}
      onPointerUp={() => (drag.current = null)}
      onPointerCancel={() => (drag.current = null)}
      onPointerLeave={() => (drag.current = null)}
    />
  );
}

function SelectionTools({ data, selected, setSelected }) {
  const all = data.machine.slots;
  return (
    <div className="km-chips">
      <button type="button" className="km-chip" onPointerDown={tap(() => setSelected(new Set(all.map((s) => s.code))))}>
        Tutte
      </button>
      <button type="button" className="km-chip" onPointerDown={tap(() => setSelected(new Set(all.filter((s) => s.enabled).map((s) => s.code))))}>
        Solo attive
      </button>
      <button type="button" className="km-chip" onPointerDown={tap(() => setSelected(new Set(all.filter((s) => !selected.has(s.code)).map((s) => s.code))))}>
        Inverti
      </button>
      <button type="button" className="km-chip" onPointerDown={tap(() => setSelected(new Set()))}>
        Nessuna
      </button>
    </div>
  );
}

function Stepper({ label, value, set, min, max, unit }) {
  return (
    <div className="km-field">
      <div className="km-label">{label}</div>
      <div className="km-stepper">
        <button type="button" className="km-step" onPointerDown={tap(() => set(Math.max(min, (value ?? min) - 1)))}>
          −
        </button>
        <div className="km-step-value">
          {value ?? '—'}
          {unit && value != null ? <span> {unit}</span> : null}
        </div>
        <button type="button" className="km-step" onPointerDown={tap(() => set(Math.min(max, (value ?? min - 1) + 1)))}>
          +
        </button>
      </div>
    </div>
  );
}

const codesText = (set, slots) => {
  const list = slots.filter((s) => set.has(s.code)).map((s) => s.code);
  return list.length > 14 ? `${list.slice(0, 14).join(' ')} … (+${list.length - 14})` : list.join(' ');
};

// ---------- 1. Test delle piste ----------

function TestTab({ call, data, reload }) {
  const slots = data.machine.slots;
  const [selected, setSelected] = useState(() => new Set(slots.filter((s) => s.enabled).map((s) => s.code)));
  const [pause, setPause] = useState(3);
  const [repeat, setRepeat] = useState(1);
  const [msg, setMsg] = useState(null);
  const info = data.slot_test;
  const run = info?.run;
  const running = run?.status === 'running';
  const list = slots.filter((s) => s.enabled && selected.has(s.code)).map((s) => s.code);

  const start = async () => {
    setMsg(null);
    try {
      await call('/api/kiosk/maintenance/slot-test', { codes: list, pause_s: pause, repeat });
    } catch (e) {
      setMsg(e.message);
    }
    reload();
  };
  const stop = async () => {
    await call('/api/kiosk/maintenance/slot-test/stop', {}).catch((e) => setMsg(e.message));
    reload();
  };
  const results = run?.results ?? [];
  const ok = results.filter((r) => r.acked === true).length;
  const bad = results.filter((r) => !r.ok || r.acked === false);
  const STATUS = { running: 'In corso', done: 'Completato', stopped: 'Interrotto', error: 'Interrotto per errore' };

  return (
    <div className="km-split">
      <SelectableMachine data={data} selected={selected} setSelected={running ? () => {} : setSelected} mode="capacity" highlight={run?.current ?? null} width={600} />
      <div className="km-panel">
        <div className="km-h">Piste da provare</div>
        <div className="km-count">
          <b>{list.length}</b> piste attive selezionate
        </div>
        {!running && <SelectionTools data={data} selected={selected} setSelected={setSelected} />}
        <div className="km-note">Tocca o trascina sul disegno per scegliere le piste. Le piste vengono erogate in ordine, una dopo l'altra.</div>
        <Stepper label="Pausa tra le piste" value={pause} set={setPause} min={1} max={60} unit="s" />
        <Stepper label="Erogazioni per pista" value={repeat} set={setRepeat} min={1} max={10} />
        {running ? (
          <button type="button" className="km-btn km-btn-danger km-btn-big" onPointerDown={tap(stop)}>
            FERMA IL TEST
          </button>
        ) : (
          <button
            type="button"
            className={`km-btn km-btn-primary km-btn-big ${list.length && !info?.blocked ? '' : 'km-off'}`}
            onPointerDown={tap(() => list.length && !info?.blocked && start())}
          >
            AVVIA IL TEST
          </button>
        )}
        {(msg || (!running && info?.blocked)) && <div className="km-alert">{msg ?? info.blocked}</div>}
        {run && (
          <div className="km-result">
            <div className="km-h">
              {STATUS[run.status]} · {run.done}/{run.total}
            </div>
            <div className="km-progress">
              <div style={{ width: `${run.total ? (run.done / run.total) * 100 : 0}%` }} />
            </div>
            {running && run.current && <div className="km-current">Erogazione pista {run.current}…</div>}
            <div className="km-note">
              {ok} confermate{bad.length ? ` · ${bad.length} con problemi: ${[...new Set(bad.map((r) => r.code))].join(' ')}` : ''}
              {run.note ? ` · ${run.note}` : ''}
            </div>
            <div className="km-log">
              {results
                .slice(-8)
                .reverse()
                .map((r, i) => (
                  <div key={i} className={r.ok && r.acked !== false ? 'km-ok' : 'km-ko'}>
                    {r.ok && r.acked !== false ? '✓' : '✗'} Pista {r.code} · {r.at.slice(11, 19)}
                    {r.acked === false ? ' · conferma non ricevuta' : ''}
                    {r.simulated ? ' · simulata' : ''}
                    {r.error ? ` · ${r.error}` : ''}
                  </div>
                ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------- 2. Impostazione delle piste ----------

function SlotsTab({ call, data, reload }) {
  const slots = data.machine.slots;
  const [selected, setSelected] = useState(() => new Set());
  const sel = slots.filter((s) => selected.has(s.code));
  const caps = [...new Set(sel.map((s) => s.capacity))];
  const [capacity, setCapacity] = useState(null);
  const [enabled, setEnabled] = useState(null); // null = invariato
  const [msg, setMsg] = useState(null);
  const [busy, setBusy] = useState(false);
  // Nuova selezione: la capienza proposta è quella comune alle piste scelte (vuota se diverse).
  const key = [...selected].sort().join(',');
  useEffect(() => {
    setCapacity(caps.length === 1 ? caps[0] : null);
    setEnabled(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
  const changes = sel.filter((s) => (capacity != null && s.capacity !== capacity) || (enabled != null && !!s.enabled !== enabled)).length;

  const apply = async () => {
    if (!changes || busy) return;
    setBusy(true);
    setMsg(null);
    try {
      await call('/api/kiosk/maintenance/slots', {
        slots: sel.map((s) => ({ id: s.id, ...(capacity != null ? { capacity } : {}), ...(enabled != null ? { enabled } : {}) })),
      });
      setMsg({ ok: true, text: `Salvato: ${sel.length} piste aggiornate` });
      await reload();
    } catch (e) {
      setMsg({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="km-split">
      <SelectableMachine data={data} selected={selected} setSelected={setSelected} mode="capacity" width={600} />
      <div className="km-panel">
        <div className="km-h">Piste selezionate</div>
        <div className="km-count">
          <b>{sel.length}</b> {sel.length === 1 ? 'pista' : 'piste'}
        </div>
        <SelectionTools data={data} selected={selected} setSelected={setSelected} />
        <div className="km-codes">{sel.length ? codesText(selected, slots) : 'Tocca o trascina sul disegno per selezionare le piste.'}</div>
        {sel.length > 0 && (
          <>
            <Stepper label={caps.length > 1 ? 'Capienza (ora diverse tra le piste)' : 'Capienza (pezzi per pista)'} value={capacity} set={setCapacity} min={0} max={99} />
            <div className="km-chips">
              {CAPACITIES.map((c) => (
                <button key={c} type="button" className={`km-chip ${capacity === c ? 'km-chip-on' : ''}`} onPointerDown={tap(() => setCapacity(c))}>
                  {c}
                </button>
              ))}
            </div>
            <div className="km-field">
              <div className="km-label">Stato</div>
              <div className="km-chips">
                {[
                  [null, 'Invariato'],
                  [true, 'Attive'],
                  [false, 'Disattivate'],
                ].map(([v, l]) => (
                  <button key={l} type="button" className={`km-chip ${enabled === v ? 'km-chip-on' : ''}`} onPointerDown={tap(() => setEnabled(v))}>
                    {l}
                  </button>
                ))}
              </div>
            </div>
            <button type="button" className={`km-btn km-btn-primary km-btn-big ${changes && !busy ? '' : 'km-off'}`} onPointerDown={tap(apply)}>
              {changes ? `APPLICA A ${changes} ${changes === 1 ? 'PISTA' : 'PISTE'}` : 'NESSUNA MODIFICA'}
            </button>
          </>
        )}
        {msg && <div className={msg.ok ? 'km-success' : 'km-alert'}>{msg.text}</div>}
        <div className="km-note">
          Capienza totale: <b>{data.machine.summary.capacity}</b> pezzi su {data.machine.summary.enabled} piste attive. I codici delle piste e il tipo di molla si cambiano dal
          gestionale.
        </div>
      </div>
    </div>
  );
}

// ---------- 3. Giacenze ----------

function StockTab({ data }) {
  const st = data.stock;
  const slots = st?.slots ?? data.machine.slots.map((s) => ({ ...s, idle: true, used: false, stock: null }));
  return (
    <div className="km-stock">
      <div className="km-stock-head">
        {st ? (
          <>
            <b>{st.contest.name}</b> · {st.tracked ? `${st.totals.stock} premi su ${st.totals.capacity} posti` : 'scorta da registrare'}
            {st.totals.empty ? ` · ${st.totals.empty} piste vuote` : ''}
            {st.totals.low ? ` · ${st.totals.low} quasi vuote` : ''}
            {st.auto_refill ? ' · refill secondo il piano' : ''}
          </>
        ) : (
          'Nessun concorso in corso: sono indicati solo i posti delle piste.'
        )}
      </div>
      <MachineFrontView
        rows={st?.rows ?? data.machine.rows}
        cols={st?.cols ?? data.machine.cols}
        slots={slots}
        kiosk={{ screen: { name: 'maintenance' } }}
        className="km-machine"
        style={{ width: 800 }}
      />
      <div className="km-note km-center">Premi rimasti / posti. Le erogazioni di manutenzione non cambiano le giacenze del concorso: rimetti nella pista i premi erogati.</div>
    </div>
  );
}

// ---------- 4. Selezione manuale ----------

const PAD = ['1', '2', '3', '4', '5', '6', '7', '8', '9', 'del', '0', 'clear'];

function ManualTab({ call, data }) {
  const slots = data.machine.slots;
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState(null);
  const slot = useMemo(() => slots.find((s) => s.code === code) ?? null, [slots, code]);
  const testRunning = data.slot_test?.run?.status === 'running';
  const press = (k) =>
    tap(() => {
      setLast(null);
      if (k === 'del') setCode((c) => c.slice(0, -1));
      else if (k === 'clear') setCode('');
      else setCode((c) => (c.length < 6 ? c + k : c));
    });
  const vend = async () => {
    if (!slot || busy || testRunning) return;
    setBusy(true);
    setLast(null);
    try {
      const r = await call('/api/kiosk/maintenance/vend', { code: slot.code });
      setLast({
        ok: r.ok && r.acked !== false && !r.simulated,
        text: r.simulated
          ? `Pista ${slot.code}: erogazione SIMULATA, la macchina non si è mossa`
          : r.ok
            ? r.acked
              ? `Pista ${slot.code} erogata: conferma ricevuta dalla macchina`
              : r.acked === false
                ? `Pista ${slot.code}: comando inviato, conferma non ricevuta`
                : `Pista ${slot.code}: comando inviato`
            : `Pista ${slot.code}: erogazione non riuscita${r.error ? ` (${r.error})` : ''}`,
      });
    } catch (e) {
      setLast({ ok: false, text: e.message });
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="km-split">
      <SelectableMachine
        data={data}
        selected={new Set()}
        setSelected={(fn) => {
          const s = fn(new Set());
          const c = [...s][0];
          if (c) {
            setCode(c);
            setLast(null);
          }
        }}
        mode="capacity"
        highlight={slot?.code ?? null}
        width={520}
      />
      <div className="km-panel">
        <div className="km-h">Pista da erogare</div>
        <div className="km-display">{code || <span>––</span>}</div>
        <div className={`km-slotinfo ${code && !slot ? 'km-ko' : ''}`}>
          {!code
            ? 'Digita il numero della pista o toccala sul disegno'
            : slot
              ? `Pista ${slot.code} · capienza ${slot.capacity}${slot.enabled ? '' : ' · disattivata'}`
              : `La pista ${code} non esiste`}
        </div>
        <div className="km-pad">
          {PAD.map((k) => (
            <button key={k} type="button" className={`km-key ${k.length > 1 ? 'km-key-fn' : ''}`} onPointerDown={press(k)}>
              {k === 'del' ? '⌫' : k === 'clear' ? 'Azzera' : k}
            </button>
          ))}
        </div>
        <button type="button" className={`km-btn km-btn-primary km-btn-big ${slot && !busy && !testRunning ? '' : 'km-off'}`} onPointerDown={tap(vend)}>
          {busy ? 'EROGAZIONE…' : slot ? `EROGA PISTA ${slot.code}` : 'EROGA'}
        </button>
        {testRunning && <div className="km-alert">Test delle piste in corso: attendi la fine o fermalo.</div>}
        {last && <div className={last.ok ? 'km-success' : 'km-alert'}>{last.text}</div>}
        <div className="km-note">L'erogazione non è una giocata e non cambia le giacenze del concorso.</div>
      </div>
    </div>
  );
}
