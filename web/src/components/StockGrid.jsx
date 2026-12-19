import { Fragment } from 'react';
import './StockGrid.css';

/**
 * Vista frontale della macchina con i premi rimasti in ogni pista. Il colore va dal verde (pista
 * piena) al rosso (vuota) in proporzione a premi rimasti / capienza.
 * Stesso componente nel gestionale e nel monitoraggio.
 *
 * slots: [{ row_idx, col_idx, code, capacity, used, stock, prize: { name } | null }]
 * used = false: pista non usata nel concorso (disattivata, senza capienza o senza premio).
 */
export function stockColor(stock, capacity) {
  const ratio = capacity > 0 ? Math.max(0, Math.min(1, stock / capacity)) : 0;
  const hue = Math.round(ratio * 120); // 0 = rosso, 60 = giallo, 120 = verde
  return {
    background: `hsl(${hue} 78% 90%)`,
    borderColor: `hsl(${hue} 62% 45%)`,
    color: `hsl(${hue} 70% 22%)`,
    bar: `hsl(${hue} 65% 45%)`,
    ratio,
  };
}

export default function StockGrid({ rows, cols, slots }) {
  const at = new Map(slots.map((s) => [`${s.row_idx}-${s.col_idx}`, s]));
  return (
    <div className="stk-wrap">
      <div className="stk" style={{ gridTemplateColumns: `var(--stk-label) repeat(${cols}, minmax(var(--stk-min), 1fr))` }}>
        <div />
        {Array.from({ length: cols }, (_, c) => (
          <div key={c} className="stk-col">
            {c + 1}
          </div>
        ))}
        {Array.from({ length: rows }, (_, r) => (
          <Fragment key={r}>
            <div className="stk-row">R{r + 1}</div>
            {Array.from({ length: cols }, (_, c) => {
              const s = at.get(`${r + 1}-${c + 1}`);
              if (s?.used && s.stock == null) {
                return (
                  <div key={c} className="stk-slot stk-unknown" title={`Pista ${s.code}${s.prize ? ` · ${s.prize.name}` : ''}: scorta non registrata (capienza ${s.capacity})`}>
                    <div className="stk-code">{s.code}</div>
                    <div className="stk-num">
                      ?<span>/{s.capacity}</span>
                    </div>
                    {s.prize && <div className="stk-prize">{s.prize.name}</div>}
                  </div>
                );
              }
              if (!s || !s.used || s.stock == null) {
                return (
                  <div key={c} className="stk-slot stk-off" title={s ? `Pista ${s.code}: non usata` : ''}>
                    <div className="stk-code">{s?.code}</div>
                    <div className="stk-num">—</div>
                  </div>
                );
              }
              const k = stockColor(s.stock, s.capacity);
              return (
                <div
                  key={c}
                  className={`stk-slot${s.stock === 0 ? ' stk-empty' : ''}`}
                  style={{ background: k.background, borderColor: k.borderColor, color: k.color }}
                  title={`Pista ${s.code}${s.prize ? ` · ${s.prize.name}` : ''}: ${s.stock} premi su ${s.capacity}`}
                >
                  <div className="stk-code">{s.code}</div>
                  <div className="stk-num">
                    {s.stock}
                    <span>/{s.capacity}</span>
                  </div>
                  {s.prize && <div className="stk-prize">{s.prize.name}</div>}
                  <div className="stk-bar">
                    <div style={{ width: `${k.ratio * 100}%`, background: k.bar }} />
                  </div>
                </div>
              );
            })}
          </Fragment>
        ))}
      </div>
      <div className="stk-legend">
        <span>Vuota</span>
        <div className="stk-gradient" />
        <span>Piena</span>
      </div>
    </div>
  );
}
