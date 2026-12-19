import { useEffect, useMemo, useRef } from 'react';

/**
 * Vista frontale della macchina con selezione delle piste: clic su una pista, trascinamento
 * (mouse e touch), clic su R1, R2… per un ripiano o sul numero di colonna per una colonna.
 * La prima pista toccata decide se il trascinamento aggiunge o toglie.
 *
 * decorate(slot) -> { style, extra } per personalizzare l'aspetto (es. colore del premio).
 */
export default function SlotGrid({ machine, selected, setSelected, decorate, minWidth = 52 }) {
  const paint = useRef(null);
  const rows = useMemo(() => {
    const r = [];
    for (let i = 1; i <= machine.rows; i++) r.push(machine.slots.filter((s) => s.row_idx === i));
    return r;
  }, [machine]);

  const toggleGroup = (ids) =>
    setSelected((cur) => {
      const n = new Set(cur);
      const all = ids.every((id) => n.has(id));
      for (const id of ids) {
        if (all) n.delete(id);
        else n.add(id);
      }
      return n;
    });
  const setOne = (id, add) =>
    setSelected((cur) => {
      if (cur.has(id) === add) return cur;
      const n = new Set(cur);
      if (add) n.add(id);
      else n.delete(id);
      return n;
    });

  const slotAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot]');
    return el ? Number(el.dataset.slot) : null;
  };
  const onPointerDown = (e) => {
    const id = slotAt(e);
    if (id == null) return;
    e.preventDefault();
    const add = !selected.has(id);
    paint.current = { add };
    setOne(id, add);
  };
  const onPointerMove = (e) => {
    if (!paint.current) return;
    const id = slotAt(e);
    if (id != null) setOne(id, paint.current.add);
  };
  useEffect(() => {
    const end = () => (paint.current = null);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);

  return (
    <div
      className="vend"
      style={{ gridTemplateColumns: `28px repeat(${machine.cols}, minmax(${minWidth}px, 1fr))`, touchAction: 'none' }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
    >
      <div />
      {Array.from({ length: machine.cols }, (_, c) => (
        <div key={c} className="vend-col-label" title="Seleziona la colonna" onClick={() => toggleGroup(machine.slots.filter((s) => s.col_idx === c + 1).map((s) => s.id))}>
          {c + 1}
        </div>
      ))}
      {rows.map((r, i) => (
        <Row key={i} index={i} slots={r} selected={selected} decorate={decorate} onRow={() => toggleGroup(r.map((s) => s.id))} />
      ))}
    </div>
  );
}

function Row({ index, slots, selected, decorate, onRow }) {
  return (
    <>
      <div className="vend-shelf-label" onClick={onRow} title="Seleziona il ripiano">
        R{index + 1}
      </div>
      {slots.map((s) => {
        const d = decorate?.(s) ?? {};
        return (
          <div key={s.id} data-slot={s.id} style={d.style} className={`vend-slot${selected.has(s.id) ? ' selected' : ''}${s.enabled ? '' : ' disabled'}`}>
            <div className="vend-code">{s.code}</div>
            {s.spring && !d.extra && <div className="vend-spring">{s.spring}</div>}
            {d.extra}
            <div className="vend-cap">{s.enabled ? `${s.capacity} pz` : 'off'}</div>
          </div>
        );
      })}
    </>
  );
}
