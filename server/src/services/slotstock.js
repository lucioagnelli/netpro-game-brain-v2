import crypto from 'node:crypto';
import { notFound } from '../errors.js';
import { getMachine } from './machine.js';
import { activeContest } from './contests.js';
import { autoLoads } from './autoload.js';

/**
 * Premi rimasti in ogni pista per un concorso, ricostruiti dal registro dei carichi e dalle vincite:
 *  - un carico (iniziale, refill o rettifica positiva) distribuisce i pezzi in modo uniforme tra le piste
 *    del gruppo, un pezzo alla volta nella pista con più spazio libero (come fa chi riempie la macchina);
 *    una rettifica negativa toglie pezzi dalle piste più piene;
 *  - ogni vincita erogata (o in erogazione) toglie un pezzo dalla pista da cui è uscita.
 * Il gruppo è la macchina intera (premio unico) o le piste di ogni premio (premi diversi per pista).
 * Senza carichi registrati la scorta del gruppo non è nota (stock = null).
 * È lo stesso calcolo usato per scegliere la pista da cui erogare (pickSlot).
 */
function computeSlotStock(db, contestId) {
  const contest = db.prepare('SELECT * FROM contests WHERE id = ?').get(contestId);
  if (!contest) throw notFound('Concorso');
  const machine = getMachine(db);
  const multi = contest.prize_mode === 'multi';

  const prizeAt = new Map(
    multi
      ? db
          .prepare('SELECT ps.row_idx, ps.col_idx, p.id, p.name, p.color FROM prize_slots ps JOIN prizes p ON p.id = ps.prize_id WHERE ps.contest_id = ?')
          .all(contest.id)
          .map((r) => [`${r.row_idx}-${r.col_idx}`, { id: r.id, name: r.name, color: r.color }])
      : [],
  );
  const slots = machine.slots.map((s) => {
    const prize = multi ? (prizeAt.get(`${s.row_idx}-${s.col_idx}`) ?? null) : null;
    // Pista non usata nel concorso: disattivata, senza capienza o (premi per pista) senza premio.
    const used = !!(s.enabled && s.capacity > 0 && (!multi || prize));
    return {
      id: s.id,
      row_idx: s.row_idx,
      col_idx: s.col_idx,
      code: s.code,
      capacity: s.capacity,
      enabled: s.enabled,
      used,
      stock: null,
      prize,
      last_vend_at: s.last_vend_at ?? null,
      vend_seq: s.vend_seq ?? 0,
    };
  });

  // Gruppi di piste: chiave = id del premio (premi per pista) oppure 'all'.
  const groupOf = (prizeId) => (multi ? String(prizeId) : 'all');
  const groups = new Map();
  for (const s of slots) {
    if (!s.used) continue;
    const k = groupOf(s.prize?.id);
    if (!groups.has(k)) groups.set(k, { slots: [], tracked: false, mismatch: 0 });
    groups.get(k).slots.push(s);
  }
  const byCode = new Map(slots.filter((s) => s.used).map((s) => [s.code, s]));

  // Registro in ordine di tempo: carichi e vincite.
  // Refill secondo il piano: carichi automatici al posto di quelli registrati (un refill dopo una vincita va applicato dopo di essa).
  const loads = (contest.auto_refill ? autoLoads(db, contest) : db.prepare('SELECT at, id, kind, quantity, prize_id FROM stock_loads WHERE contest_id = ?').all(contest.id)).map(
    (l) => ({
      t: l.at,
      o: l.after_win ? 2 : 0,
      id: l.id,
      load: l,
    }),
  );
  const wins = db
    .prepare("SELECT played_at, id, slot_code FROM plays WHERE contest_id = ? AND result = 'win' AND delivery IN ('pending', 'delivered') AND slot_code IS NOT NULL")
    .all(contest.id)
    .map((w) => ({ t: w.played_at, o: 1, id: w.id, win: w }));
  const log = [...loads, ...wins].sort((a, b) => (a.t < b.t ? -1 : a.t > b.t ? 1 : a.o - b.o || a.id - b.id));

  for (const e of log) {
    if (e.load) {
      const g = groups.get(groupOf(e.load.prize_id));
      if (!g) continue;
      if (!g.tracked) {
        g.tracked = true;
        for (const s of g.slots) s.stock = 0;
      }
      let q = e.load.quantity;
      while (q > 0) {
        const s = g.slots.reduce((best, x) => (x.capacity - x.stock > best.capacity - best.stock ? x : best), g.slots[0]);
        if (s.capacity - s.stock <= 0) break; // oltre la capienza: non dovrebbe succedere (controllato al carico)
        s.stock++;
        q--;
      }
      while (q < 0) {
        const s = g.slots.reduce((best, x) => (x.stock > best.stock ? x : best), g.slots[0]);
        if (s.stock <= 0) break;
        s.stock--;
        q++;
      }
    } else {
      const s = byCode.get(e.win.slot_code);
      if (!s) continue;
      const g = groups.get(groupOf(s.prize?.id));
      if (!g?.tracked) continue; // vincite prima del primo carico registrato
      if (s.stock > 0) s.stock--;
      else g.mismatch++; // premio uscito da una pista che risultava vuota
    }
  }

  const used = slots.filter((s) => s.used);
  const known = used.filter((s) => s.stock != null);
  const tracked = used.length > 0 && known.length === used.length;
  return {
    contest: { id: contest.id, code: contest.code, name: contest.name, prize_mode: contest.prize_mode },
    auto_refill: !!contest.auto_refill,
    rows: machine.rows,
    cols: machine.cols,
    tracked,
    untracked: used.length - known.length,
    totals: {
      stock: known.reduce((a, s) => a + s.stock, 0),
      capacity: used.reduce((a, s) => a + s.capacity, 0),
      empty: known.filter((s) => s.stock === 0).length,
      low: known.filter((s) => s.stock > 0 && s.stock / s.capacity <= 0.25).length,
      mismatch: [...groups.values()].reduce((a, g) => a + g.mismatch, 0),
    },
    slots: slots.map(({ last_vend_at, vend_seq, ...s }) => s),
    _slots: slots,
  };
}

/** Scorte delle piste di un concorso (vedi computeSlotStock). */
export function slotStock(db, contestId) {
  const { _slots, ...st } = computeSlotStock(db, contestId);
  return st;
}

/** Scorte delle piste del concorso in corso (null se oggi non c'è un concorso). */
export function currentSlotStock(db, now) {
  const c = activeContest(db, now);
  return c ? slotStock(db, c.id) : null;
}

/**
 * Pista da cui erogare: fra le piste del premio (o tutte, con premio unico) si considerano solo quelle
 * con più pezzi, così tutte le piste si svuotano allo stesso ritmo. Fra queste la scelta è casuale
 * (generatore crittografico), escludendo quando possibile:
 *  - le piste vicine all'ultima erogata (stesso ripiano o ripiani adiacenti, colonne adiacenti);
 *  - le piste erogate più di recente (circa un terzo delle candidate).
 * Così le erogazioni non seguono la sequenza delle piste (11, 12, 13…) e appaiono casuali.
 * Senza carichi registrati si considerano le piste piene meno le vincite già uscite da ognuna.
 */
export function pickSlotByStock(db, contestId, prizeId = null, randomInt = crypto.randomInt) {
  const st = computeSlotStock(db, contestId);
  const multi = st.contest.prize_mode === 'multi' && prizeId != null;
  const outBy = new Map(
    db
      .prepare(
        "SELECT slot_code, COUNT(*) AS n FROM plays WHERE contest_id = ? AND result = 'win' AND delivery IN ('pending', 'delivered') AND slot_code IS NOT NULL GROUP BY slot_code",
      )
      .all(contestId)
      .map((r) => [r.slot_code, r.n]),
  );
  const all = st._slots
    .filter((s) => s.enabled && s.capacity > 0 && (!multi || s.prize?.id === prizeId))
    .map((s) => ({ s, est: s.stock ?? Math.max(0, s.capacity - (outBy.get(s.code) ?? 0)) }));
  if (all.length === 0) return null;
  // Ultima pista erogata nella macchina (qualsiasi premio): riferimento per "vicine".
  const last = st._slots.filter((s) => s.vend_seq > 0).sort((a, b) => b.vend_seq - a.vend_seq)[0];
  const pick = chooseSlot(all, last, randomInt);
  return { ...pick.s, estimated: pick.est };
}

/**
 * Scelta della pista fra le candidate [{ s: { id, row_idx, col_idx, vend_seq }, est }] (est = pezzi
 * nella pista): solo quelle con più pezzi, poi a caso evitando le vicine all'ultima erogata (last) e
 * le più recenti. Usata dalla macchina e dal simulatore del concorso.
 */
export function chooseSlot(all, last, randomInt = crypto.randomInt) {
  const best = Math.max(...all.map((x) => x.est));
  let cand = all.filter((x) => x.est === best);
  const narrow = (keep) => {
    const next = cand.filter(keep);
    if (next.length > 0) cand = next;
  };
  if (last) narrow((x) => !(Math.abs(x.s.row_idx - last.row_idx) <= 1 && Math.abs(x.s.col_idx - last.col_idx) <= 1));
  const recent = Math.floor(cand.length / 3);
  if (recent > 0) {
    const byRecent = cand.filter((x) => x.s.vend_seq > 0).sort((a, b) => b.s.vend_seq - a.s.vend_seq);
    const exclude = new Set(byRecent.slice(0, recent).map((x) => x.s.id));
    narrow((x) => !exclude.has(x.s.id));
  }
  return cand[randomInt(cand.length)];
}
