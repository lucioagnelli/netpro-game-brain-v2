import { stockColor } from './StockGrid.jsx';
import { kioskScreenLabel } from '../format.js';

/*
 * Vista frontale della macchina ULISSE (disegno tecnico in docs/ULISSE.pdf), in millimetri:
 * mobile 925,5 × 1809; vano piste 590 × 1200 a 77,5 dal bordo sinistro e 60 dall'alto; a destra la
 * zona del touchscreen (al posto di pulsantiera e gettoniera); sotto, lo sportello di ritiro.
 */
const W = 925.5;
const UPPER_H = 1310; // anta superiore
const LOWER_H = 391; // parte bassa con lo sportello di ritiro
const PLINTH_H = 82; // zoccolo con le griglie
const FEET_H = 26;
const H = UPPER_H + LOWER_H + PLINTH_H + FEET_H;
const WIN = { x: 77.5, y: 60, w: 590, h: 1200 };
const RIGHT = { x: WIN.x + WIN.w, w: W - WIN.x - WIN.w }; // zona destra: 258
// Touchscreen verticale 16:9, largo 258 con la cornice (tutta la zona destra), in alto come la prima buchetta della pulsantiera.
const TS = { w: 258, h: 258 * (16 / 9), y: 208 };
TS.x = RIGHT.x + (RIGHT.w - TS.w) / 2;
const HATCH = { x: 135, y: UPPER_H + 24, w: 473, h: 167 };

const SCREEN_COLOR = {
  cover: '#495057',
  entry: '#1c7ed6',
  checking: '#1c7ed6',
  invalid: '#f08c00',
  locked: '#f08c00',
  win: '#2b8a3e',
  lose: '#3b5bdb',
  error: '#e03131',
  offline: '#e03131',
  boot: '#495057',
  maintenance: '#e8590c',
  simulation: '#7048e8',
};

/** Testo su più righe (SVG non va a capo da solo). */
function wrap(text, max) {
  const words = String(text).split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > max) {
      lines.push(cur);
      cur = w;
    } else cur = cur ? `${cur} ${w}` : w;
  }
  if (cur) lines.push(cur);
  return lines;
}

function Slots({ rows, cols, slots, mode, selected, highlight }) {
  const cw = WIN.w / cols;
  const ch = WIN.h / rows;
  const label = Math.min(44, ch * 0.24); // spazio per il numero della pista sotto la casella
  const size = Math.min(cw * 0.92, (ch - label) * 0.9);
  const at = new Map(slots.map((s) => [`${s.row_idx}-${s.col_idx}`, s]));
  const out = [];
  for (let r = 1; r <= rows; r++) {
    for (let c = 1; c <= cols; c++) {
      const s = at.get(`${r}-${c}`);
      if (!s) continue;
      const x = WIN.x + (c - 1) * cw + (cw - size) / 2;
      const y = WIN.y + (r - 1) * ch + (ch - label - size) / 2 + 4;
      let fill = '#f1f3f5';
      let stroke = '#ced4da';
      let color = '#adb5bd';
      let text = '—';
      let title = `Pista ${s.code}: non usata`;
      if (mode === 'capacity') {
        // Impostazione delle piste: capienza (o OFF se disattivata).
        fill = s.enabled ? '#e7f5ff' : '#f1f3f5';
        stroke = s.enabled ? '#4dabf7' : '#ced4da';
        color = s.enabled ? '#1864ab' : '#adb5bd';
        text = s.enabled ? String(s.capacity) : 'OFF';
        title = `Pista ${s.code}: ${s.enabled ? `capienza ${s.capacity}` : 'disattivata'}`;
      } else if (s.idle) {
        fill = s.enabled ? '#f1f3f5' : '#f8f9fa';
        stroke = s.enabled ? '#adb5bd' : '#dee2e6';
        color = '#868e96';
        text = s.enabled ? `–/${s.capacity}` : '—';
        title = s.enabled ? `Pista ${s.code}: ${s.capacity} posti (nessun concorso in corso)` : `Pista ${s.code}: disattivata`;
      } else if (s.used && s.stock == null) {
        fill = '#e9ecef';
        stroke = '#868e96';
        color = '#495057';
        text = `?/${s.capacity}`;
        title = `Pista ${s.code}: scorta non registrata (capienza ${s.capacity})`;
      } else if (s.used) {
        const k = stockColor(s.stock, s.capacity);
        fill = k.background;
        stroke = k.borderColor;
        color = k.color;
        text = `${s.stock}/${s.capacity}`;
        title = `Pista ${s.code}${s.prize ? ` · ${s.prize.name}` : ''}: ${s.stock} premi su ${s.capacity} posti`;
      }
      const fs = Math.min(size * 0.42, (size * 1.5) / Math.max(3, text.length));
      const isSel = selected?.has(s.code);
      const isHi = highlight === s.code;
      out.push(
        <g key={`${r}-${c}`} data-slot={s.code}>
          <title>{title}</title>
          {(isSel || isHi) && (
            <rect
              x={x - 9}
              y={y - 9}
              width={size + 18}
              height={size + 18}
              rx={size * 0.16}
              fill={isHi ? 'rgba(28,126,214,.45)' : 'rgba(250,176,5,.28)'}
              stroke={isHi ? '#1864ab' : '#f59f00'}
              strokeWidth={isHi ? 12 : 8}
              className={isHi ? 'mf-blink' : undefined}
            />
          )}
          <rect x={x} y={y} width={size} height={size} rx={size * 0.1} fill={fill} stroke={stroke} strokeWidth={3} />
          <text x={x + size / 2} y={y + size / 2} fill={color} fontSize={fs} fontWeight={700} textAnchor="middle" dominantBaseline="central">
            {text}
          </text>
          <text
            x={x + size / 2}
            y={y + size + label * 0.62}
            fill={isSel || isHi ? '#000' : '#343a40'}
            fontSize={label * 0.78}
            fontWeight={isSel || isHi ? 800 : 600}
            textAnchor="middle"
            dominantBaseline="central"
          >
            {s.code}
          </text>
        </g>,
      );
    }
  }
  return out;
}

function Touchscreen({ ts }) {
  const screen = ts?.screen;
  const remote = ts?.remote_screen;
  const bg = screen ? (SCREEN_COLOR[screen.name] ?? '#495057') : '#212529';
  const label = screen ? kioskScreenLabel(screen) : 'Nessun dato dallo schermo';
  const lines = wrap(label, 11);
  const inner = { x: TS.x + 10, y: TS.y + 10, w: TS.w - 20, h: TS.h - 20 };
  const cy = inner.y + inner.h / 2 - ((lines.length - 1) * 40) / 2;
  const live = screen && (screen.name === 'entry' || screen.name === 'checking' || screen.name === 'maintenance');
  return (
    <g>
      <title>{`Touchscreen: ${label}${remote ? ` · browser di prova: ${kioskScreenLabel(remote)}` : ''}`}</title>
      <rect x={TS.x} y={TS.y} width={TS.w} height={TS.h} rx={8} fill="#111" />
      <rect x={inner.x} y={inner.y} width={inner.w} height={inner.h} rx={3} fill={bg} className={live ? 'mf-live' : undefined} />
      <text x={inner.x + inner.w / 2} y={inner.y + 34} fill="rgba(255,255,255,.75)" fontSize={22} fontWeight={600} textAnchor="middle" letterSpacing={2}>
        TOUCHSCREEN
      </text>
      {lines.map((l, i) => (
        <text key={i} x={inner.x + inner.w / 2} y={cy + i * 40} fill="#fff" fontSize={34} fontWeight={700} textAnchor="middle" dominantBaseline="central">
          {l}
        </text>
      ))}
      {screen?.since && (
        <text x={inner.x + inner.w / 2} y={inner.y + inner.h - 26} fill="rgba(255,255,255,.75)" fontSize={22} textAnchor="middle">
          dalle {screen.since.slice(11, 16)}
        </text>
      )}
      {remote && (
        <text x={inner.x + inner.w / 2} y={inner.y + inner.h - 52} fill="#ffe066" fontSize={16} textAnchor="middle">
          Prova: {kioskScreenLabel(remote).slice(0, 22)}
        </text>
      )}
    </g>
  );
}

/**
 * Disegno della macchina vista di fronte: piste con premi rimasti / posti (colore dal verde al
 * rosso) e pagina mostrata dal touchscreen. Solo presentazione: i dati arrivano dalle props.
 * Stesso file nel gestionale e nel monitoraggio.
 *
 * slots: [{ row_idx, col_idx, code, capacity, used, stock, enabled, idle, prize }]
 *   idle = nessun concorso in corso: si mostrano solo i posti.
 * kiosk: { screen, remote_screen } pagina attuale del touchscreen (e del browser di prova).
 * Facoltativi (manutenzione dal touchscreen):
 *   mode = 'capacity': le caselle mostrano la capienza (OFF se la pista è disattivata);
 *   selected: Set dei codici delle piste selezionate (bordo giallo); highlight: codice della pista
 *   in erogazione (bordo blu). Ogni pista ha l'attributo data-slot con il suo codice.
 */
export default function MachineFrontView({ rows, cols, slots, kiosk, mode = 'stock', selected = null, highlight = null, className = '', ...rest }) {
  const vents = Array.from({ length: 9 }, (_, i) => i);
  return (
    <svg viewBox={`-4 -4 ${W + 8} ${H + 8}`} className={`machine-front ${className}`} role="img" aria-label="Vista frontale della macchina" {...rest}>
      {/* Anta superiore */}
      <rect x={0} y={0} width={W} height={UPPER_H} rx={6} fill="#b5b8bb" stroke="#212529" strokeWidth={5} />
      {/* Vano piste (vetro) */}
      <rect x={WIN.x} y={WIN.y} width={WIN.w} height={WIN.h} fill="#f8f9fa" stroke="#343a40" strokeWidth={4} />
      {rows && cols ? <Slots rows={rows} cols={cols} slots={slots} mode={mode} selected={selected} highlight={highlight} /> : null}
      <Touchscreen ts={kiosk} />
      {/* Parte bassa con lo sportello di ritiro */}
      <rect x={0} y={UPPER_H} width={W} height={LOWER_H} fill="#b5b8bb" stroke="#212529" strokeWidth={5} />
      <rect x={HATCH.x} y={HATCH.y} width={HATCH.w} height={HATCH.h} fill="#e9ecef" stroke="#212529" strokeWidth={5} />
      <rect x={HATCH.x + 8} y={HATCH.y + HATCH.h - 20} width={HATCH.w - 16} height={12} fill="#ced4da" />
      <text x={HATCH.x + HATCH.w / 2} y={HATCH.y + HATCH.h / 2 - 6} fill="#868e96" fontSize={30} textAnchor="middle" dominantBaseline="central">
        Ritiro premio
      </text>
      {/* Zoccolo e piedini */}
      <rect x={0} y={UPPER_H + LOWER_H} width={W} height={PLINTH_H} fill="#343a40" stroke="#212529" strokeWidth={5} />
      {vents.map((i) => (
        <g key={i}>
          {[0, 1, 2, 3, 4].map((k) => (
            <rect key={k} x={22 + i * 99} y={UPPER_H + LOWER_H + 14 + k * 12} width={78} height={6} rx={2} fill="#6c757d" />
          ))}
        </g>
      ))}
      <rect x={10} y={UPPER_H + LOWER_H + PLINTH_H} width={56} height={FEET_H} rx={6} fill="#212529" />
      <rect x={W - 66} y={UPPER_H + LOWER_H + PLINTH_H} width={56} height={FEET_H} rx={6} fill="#212529" />
    </svg>
  );
}
