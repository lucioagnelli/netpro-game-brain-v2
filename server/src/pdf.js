import PDFDocument from 'pdfkit';
import { WEEKDAYS, isoWeekday } from './time.js';
import { getContest, getSchedule } from './services/contests.js';
import { getPlan } from './services/plan.js';
import { contestStats } from './services/stats.js';
import { listBatches } from './services/codes.js';
import { getRefill } from './services/refill.js';
import { getPrizes } from './services/prizes.js';
import { getMachine } from './services/machine.js';
import { REASONS } from './services/plays.js';

const C = { primary: '#3b5bdb', text: '#212529', dim: '#868e96', line: '#dee2e6', zebra: '#f8f9fa', head: '#edf2ff', win: '#12b886', plays: '#91a7ff', warn: '#e8590c' };
const STATUS = { draft: 'Bozza', scheduled: 'Programmato', running: 'In corso', ended: 'Concluso' };
const DAY_MODE = { hours: 'proporzionale alle ore di apertura', equal: 'uguale per ogni giorno', manual: 'manuale' };
const INTRADAY = { stratified: 'regolare (un momento casuale per fascia)', uniform: 'casuale puro' };
const ROLLOVER = { carry: 'restano in palio per le giocate successive', same_day: 'scadono a fine giornata' };
const PARITY = { none: 'N', even: 'E', odd: 'O' };

// I font standard PDF (WinAnsi) hanno le lettere accentate ma non alcuni simboli: li sostituisco.
const t = (v) => String(v ?? '').replace(/→/g, '-').replace(/×/g, 'x').replace(/−/g, '-');
const num = (n) => (n == null ? '-' : Number(n).toLocaleString('it-IT'));
const pct = (n) => `${(n * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`;
const date = (d) => (d ? d.slice(0, 10).split('-').reverse().join('/') : '-');
const dateTime = (d) => (d ? `${date(d)} ${d.slice(11, 16)}` : '-');
const dayLabel = (d) => `${WEEKDAYS[isoWeekday(d)].slice(0, 3)} ${date(d)}`;

/** Scrive nel response il PDF riassuntivo del concorso. */
export function contestReportPdf(db, contestId, now, out) {
  const contest = getContest(db, contestId, now);
  const schedule = getSchedule(db, contest.id);
  const plan = getPlan(db, contest.id, now);
  const stats = contestStats(db, contest.id, now);
  const batches = listBatches(db, contest.id);
  const refill = getRefill(db, contest.id, now);
  const machine = getMachine(db);
  const prizeInfo = getPrizes(db, contest.id, now);

  const doc = new PDFDocument({ size: 'A4', margins: { top: 50, bottom: 55, left: 42, right: 42 }, bufferPages: true, info: { Title: t(`Riepilogo concorso ${contest.code}`), Author: 'NetworkPro Game Brain' } });
  doc.pipe(out);
  const L = doc.page.margins.left;
  const W = doc.page.width - L - doc.page.margins.right;
  const bottom = () => doc.page.height - doc.page.margins.bottom;
  const ensure = (h) => {
    if (doc.y + h > bottom()) doc.addPage();
  };

  const section = (title, subtitle) => {
    ensure(70);
    doc.moveDown(0.8);
    doc.font('Helvetica-Bold').fontSize(13).fillColor(C.primary).text(t(title), L, doc.y);
    if (subtitle) doc.font('Helvetica').fontSize(8.5).fillColor(C.dim).text(t(subtitle), L, doc.y, { width: W });
    const y = doc.y + 3;
    doc.moveTo(L, y).lineTo(L + W, y).lineWidth(0.7).strokeColor(C.line).stroke();
    doc.y = y + 7;
  };

  // Titoletto di una tabella: va a pagina nuova insieme alle prime righe, mai da solo in fondo.
  const subheading = (text) => {
    ensure(70);
    doc.font('Helvetica-Bold').fontSize(9).fillColor(C.text).text(t(text), L, doc.y + 2);
    doc.moveDown(0.3);
  };

  // Coppie etichetta/valore su due colonne.
  const kv = (pairs, cols = 2) => {
    const colW = W / cols;
    for (let i = 0; i < pairs.length; i += cols) {
      ensure(28);
      const y = doc.y;
      let h = 0;
      pairs.slice(i, i + cols).forEach(([k, v], j) => {
        const x = L + j * colW;
        doc.font('Helvetica').fontSize(7.5).fillColor(C.dim).text(t(k).toUpperCase(), x, y, { width: colW - 10 });
        doc.font('Helvetica').fontSize(10).fillColor(C.text).text(t(v || '-'), x, doc.y + 1, { width: colW - 10 });
        h = Math.max(h, doc.y - y);
      });
      doc.y = y + h + 6;
    }
  };

  // Riquadri con i numeri principali.
  const boxes = (items) => {
    ensure(52);
    const gap = 8;
    const bw = (W - gap * (items.length - 1)) / items.length;
    const y = doc.y;
    items.forEach(([label, value, color], i) => {
      const x = L + i * (bw + gap);
      doc.roundedRect(x, y, bw, 44, 4).fillAndStroke('#ffffff', C.line);
      doc.font('Helvetica').fontSize(7).fillColor(C.dim).text(t(label).toUpperCase(), x + 7, y + 7, { width: bw - 14 });
      doc.font('Helvetica-Bold').fontSize(14).fillColor(color ?? C.text).text(t(value), x + 7, y + 21, { width: bw - 14 });
    });
    doc.y = y + 52;
  };

  // Tabella con intestazione ripetuta a ogni cambio pagina.
  const table = (columns, rows, { fontSize = 8.5, empty = 'Nessun dato.' } = {}) => {
    const total = columns.reduce((a, c) => a + c.width, 0);
    const cols = columns.map((c) => ({ ...c, w: (c.width / total) * W }));
    const rowH = fontSize + 7;
    const header = () => {
      const y = doc.y;
      doc.rect(L, y, W, rowH + 1).fill(C.head);
      let x = L;
      for (const c of cols) {
        doc.font('Helvetica-Bold').fontSize(fontSize - 0.5).fillColor(C.text).text(t(c.label), x + 4, y + 4, { width: c.w - 8, align: c.align ?? 'left', lineBreak: false, ellipsis: true });
        x += c.w;
      }
      doc.y = y + rowH + 1;
    };
    ensure(rowH * 3);
    header();
    if (rows.length === 0) {
      doc.font('Helvetica').fontSize(fontSize).fillColor(C.dim).text(t(empty), L + 4, doc.y + 4);
      doc.moveDown(0.5);
      return;
    }
    rows.forEach((r, i) => {
      if (doc.y + rowH > bottom()) {
        doc.addPage();
        header();
      }
      const y = doc.y;
      if (i % 2 === 1) doc.rect(L, y, W, rowH).fill(C.zebra);
      let x = L;
      cols.forEach((c, j) => {
        const style = r._style?.[j] ?? {};
        doc.font(style.bold ? 'Helvetica-Bold' : 'Helvetica').fontSize(fontSize).fillColor(style.color ?? (r._dim ? C.dim : C.text));
        doc.text(t(r[j]), x + 4, y + 3.5, { width: c.w - 8, align: c.align ?? 'left', lineBreak: false, ellipsis: true });
        x += c.w;
      });
      doc.y = y + rowH;
    });
    doc.moveDown(0.4);
  };

  // Grafico a barre: giocate e vincite per giorno.
  const chart = (data, height = 120) => {
    ensure(height + 40);
    const y0 = doc.y + 4;
    const max = Math.max(1, ...data.map((d) => d.plays));
    const step = Math.pow(10, Math.floor(Math.log10(max)));
    const top = Math.ceil(max / step) * step;
    const left = L + 30;
    const cw = W - 30;
    doc.font('Helvetica').fontSize(7).fillColor(C.dim);
    for (let k = 0; k <= 4; k++) {
      const v = (top * k) / 4;
      const y = y0 + height - (height * k) / 4;
      doc.moveTo(left, y).lineTo(left + cw, y).lineWidth(0.4).strokeColor(C.line).stroke();
      doc.text(num(Math.round(v)), L, y - 3.5, { width: 26, align: 'right' });
    }
    const bw = cw / data.length;
    const labelEvery = Math.ceil(data.length / 16);
    data.forEach((d, i) => {
      const x = left + i * bw;
      const ph = (d.plays / top) * height;
      const wh = (d.wins / top) * height;
      doc.rect(x + bw * 0.15, y0 + height - ph, bw * 0.4, ph).fill(C.plays);
      doc.rect(x + bw * 0.55, y0 + height - wh, bw * 0.3, wh).fill(C.win);
      if (i % labelEvery === 0) doc.fillColor(C.dim).fontSize(6.5).text(d.label, x - 4, y0 + height + 4, { width: bw * labelEvery, lineBreak: false });
    });
    const ly = y0 + height + 16;
    doc.rect(left, ly, 8, 8).fill(C.plays);
    doc.fillColor(C.text).fontSize(8).text('Giocate', left + 12, ly);
    doc.rect(left + 70, ly, 8, 8).fill(C.win);
    doc.fillColor(C.text).text('Vincite', left + 82, ly);
    doc.y = ly + 16;
  };

  // ---------- Intestazione ----------
  doc.rect(0, 0, doc.page.width, 6).fill(C.primary);
  doc.font('Helvetica').fontSize(9).fillColor(C.dim).text('NetworkPro Game Brain  ·  Riepilogo concorso', L, 24);
  doc.font('Helvetica-Bold').fontSize(22).fillColor(C.text).text(t(contest.name), L, 40, { width: W });
  doc.font('Helvetica').fontSize(11).fillColor(C.dim).text(t(`${contest.code}  ·  ${contest.venue}${contest.city ? `, ${contest.city}` : ''}  ·  ${date(contest.start_date)} - ${date(contest.end_date)}`), { width: W });
  doc.font('Helvetica-Bold').fontSize(9).fillColor(contest.status === 'running' ? C.win : C.primary).text(`${STATUS[contest.status].toUpperCase()}   `, { continued: true });
  doc.font('Helvetica').fillColor(C.dim).text(t(`Documento generato il ${dateTime(now)}`));
  doc.moveDown(0.6);

  const tt = stats.totals;
  const ps = plan.summary;
  boxes([
    ['Premi del concorso', num(contest.total_prizes)],
    ['Giocate', num(tt.plays)],
    ['Vincite', num(tt.wins), C.win],
    ['Premi residui', num(plan.generated ? ps.remaining : contest.total_prizes), C.warn],
    contest.use_codes ? ['Codici usati', `${num(stats.codes.used)} / ${num(stats.codes.total)}`] : ['Avvio della giocata', 'tocco'],
  ]);

  // ---------- Dati ----------
  section('Dati del concorso');
  kv([
    ['Nome', contest.name],
    ['Codice', contest.code],
    ['Centro commerciale', contest.venue],
    ['Città', contest.city],
    ['Indirizzo / posizione macchina', contest.address],
    ['Periodo', `dal ${date(contest.start_date)} al ${date(contest.end_date)} (${plan.days.length} giorni, ${ps.open_days} di apertura)`],
    ['Numero massimo di premi', num(contest.total_prizes)],
    ['Stato', STATUS[contest.status]],
  ]);
  if (contest.notes) kv([['Note', contest.notes]], 1);

  section('Macchina');
  kv([
    ['Nome', machine.name],
    ['Matricola', machine.serial_number],
    ['Modello', machine.model],
    ['Layout', `${machine.rows} ripiani x ${machine.cols} piste (${machine.summary.enabled} attive)`],
    ['Capienza totale', `${num(machine.summary.capacity)} pezzi`],
    ['Seriale', `${machine.serial_port} ${machine.baud_rate} ${machine.data_bits}${PARITY[machine.parity]}${machine.stop_bits}`],
  ]);

  section('Orari di apertura');
  table(
    [{ label: 'Giorno', width: 2 }, { label: 'Orario', width: 3 }],
    schedule.weekly.map((h) => [WEEKDAYS[h.weekday], h.closed ? 'Chiuso' : `${h.open_time} - ${h.close_time}`]),
  );
  if (schedule.exceptions.length) {
    subheading('Eccezioni di calendario');
    table(
      [{ label: 'Data', width: 2 }, { label: 'Orario', width: 2 }, { label: 'Nota', width: 4 }],
      schedule.exceptions.map((e) => [dayLabel(e.date), e.closed ? 'Chiuso' : `${e.open_time} - ${e.close_time}`, e.note]),
    );
  }

  // ---------- Premi ----------
  if (contest.prize_mode === 'multi') {
    section('Premi', 'Premi diversi per pista: ogni pista contiene un solo tipo di premio.');
    const byPrize = new Map(plan.prizes.map((p) => [p.id, p]));
    table(
      [
        { label: 'Premio', width: 3 },
        { label: 'Pezzi', width: 1, align: 'right' },
        { label: 'Piste', width: 3.4 },
        { label: 'Capienza', width: 1.2, align: 'right' },
        { label: 'Vinti', width: 1, align: 'right' },
        { label: 'Residui', width: 1.1, align: 'right' },
      ],
      prizeInfo.prizes.map((p) => {
        const s = byPrize.get(p.id);
        return [p.name, num(p.quantity), p.slot_codes.join(', ') || '-', num(p.capacity), num(s?.won ?? 0), num(plan.generated ? (s?.remaining ?? 0) : p.quantity)];
      }),
      { fontSize: 8, empty: 'Nessun premio definito.' },
    );
  } else {
    section('Premi');
    kv([['Modalità', 'Premio unico (contenitore a sorpresa), erogabile da tutte le piste attive']]);
  }

  // ---------- Piano ----------
  section('Piano vincite', 'Sistema ora, minuto e secondo vincente: vince la prima giocata effettuata dopo il momento vincente.');
  if (plan.generated) {
    kv([
      ['Generato il', dateTime(plan.generated_at)],
      ['Momenti vincenti', num(ps.moments)],
      ['Ripartizione tra i giorni', DAY_MODE[contest.day_mode]],
      ['Distribuzione nella giornata', INTRADAY[contest.intraday]],
      ['Momenti non giocati', ROLLOVER[contest.rollover]],
      ['Generatore', 'crittografico (CSPRNG)'],
      ['Vinti', num(ps.assigned)],
      ['In attesa di giocata', num(ps.due)],
      ...(contest.rollover === 'same_day' ? [['Scaduti', num(ps.expired)]] : []),
      ['Ancora in palio', num(ps.remaining)],
    ]);
  } else {
    doc.font('Helvetica').fontSize(10).fillColor(C.warn).text('Il piano vincite non è ancora stato generato. La tabella mostra la ripartizione proposta.', L, doc.y, { width: W });
    doc.moveDown(0.5);
  }

  // ---------- Andamento ----------
  const byDay = new Map(stats.byDay.map((d) => [d.date, d]));
  section('Andamento giornaliero', 'Premi previsti dal piano, giocate, vincite e giocate rifiutate per ogni giorno.');
  if (tt.plays > 0) {
    chart(stats.byDay.map((d) => ({ label: `${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`, plays: d.plays, wins: d.wins })));
  }
  table(
    [
      { label: 'Giorno', width: 2.2 },
      { label: 'Orario', width: 2 },
      { label: 'Premi previsti', width: 1.5, align: 'right' },
      { label: 'Giocate', width: 1.3, align: 'right' },
      { label: 'Vincite', width: 1.3, align: 'right' },
      { label: 'Rifiutate', width: 1.3, align: 'right' },
    ],
    [
      ...plan.days.map((d) => {
        const s = byDay.get(d.date);
        return Object.assign([dayLabel(d.date) + (d.exception?.note ? ` (${d.exception.note})` : ''), d.closed ? 'Chiuso' : `${d.open} - ${d.close}`, num(d.prizes), num(s?.plays ?? 0), num(s?.wins ?? 0), num(s?.rejected ?? 0)], { _dim: d.closed });
      }),
      Object.assign(['Totale', '', num(plan.days.reduce((a, d) => a + d.prizes, 0)), num(tt.plays), num(tt.wins), num(tt.rejected)], {
        _style: Array(6).fill({ bold: true }),
      }),
    ],
    { fontSize: 8 },
  );

  // ---------- Statistiche ----------
  section('Statistiche delle giocate');
  kv(
    [
      ['Giocate valide', num(tt.plays)],
      ['Vincite', num(tt.wins)],
      ['Percentuale di vincita', pct(tt.win_rate)],
      ['Media giocate al giorno', num(tt.avg_per_day)],
      ['Prima giocata', dateTime(tt.first_play)],
      ['Ultima giocata', dateTime(tt.last_play)],
      ['Premi consegnati', num(tt.delivered)],
      ['Consegne da verificare', num(tt.pending + tt.failed)],
    ],
    4,
  );
  const busy = stats.byHour.filter((h) => h.plays > 0);
  if (busy.length) {
    subheading('Giocate per fascia oraria');
    table(
      [{ label: 'Fascia', width: 2 }, { label: 'Giocate', width: 1.5, align: 'right' }, { label: 'Vincite', width: 1.5, align: 'right' }, { label: '% sul totale', width: 1.5, align: 'right' }],
      busy.map((h) => [`${String(h.hour).padStart(2, '0')}:00 - ${String(h.hour + 1).padStart(2, '0')}:00`, num(h.plays), num(h.wins), pct(h.plays / tt.plays)]),
      { fontSize: 8 },
    );
  }
  if (stats.rejectedBy.length) {
    subheading('Giocate rifiutate per motivo');
    table([{ label: 'Motivo', width: 4 }, { label: 'Giocate', width: 1, align: 'right' }], stats.rejectedBy.map((r) => [REASONS[r.reason] ?? r.reason, num(r.n)]), { fontSize: 8 });
  }

  // ---------- Codici ----------
  if (!contest.use_codes) {
    section('Avvio della giocata', 'Concorso senza codici: la giocata parte con un tocco dello schermo.');
    kv([['Pausa minima tra due giocate', contest.play_pause_s ? `${num(contest.play_pause_s)} secondi` : 'nessuna']]);
  }
  if (contest.use_codes || stats.codes.total > 0) section('Codici di gioco', 'Codici numerici a 6 cifre, univoci e monouso.');
  if (contest.use_codes || stats.codes.total > 0) {
  kv(
    [
      ['Generati', num(stats.codes.total)],
      ['Usati', num(stats.codes.used)],
      ['Disponibili', num(stats.codes.available)],
      ['Annullati', num(stats.codes.void)],
    ],
    4,
  );
  table(
    [
      { label: 'Lotto', width: 3 },
      { label: 'Creato', width: 2 },
      { label: 'Codici', width: 1.2, align: 'right' },
      { label: 'Usati', width: 1.2, align: 'right' },
      { label: 'Disponibili', width: 1.4, align: 'right' },
      { label: 'Esportato', width: 2 },
    ],
    batches.map((b) => [b.label + (b.voided_at ? ' (annullato)' : ''), dateTime(b.created_at), num(b.total), num(b.used), num(b.available), b.exported_at ? dateTime(b.exported_at) : 'mai']),
    { fontSize: 8, empty: 'Nessun lotto generato.' },
  );
  }

  // ---------- Refill ----------
  const multi = contest.prize_mode === 'multi';
  const rule = contest.refill_mode === 'empty' ? 'a macchina vuota' : `quando restano ${contest.refill_threshold} pezzi ${contest.refill_unit === 'slot' ? `per pista (${refill.threshold_pieces} nella macchina)` : 'nella macchina'}`;
  section('Refill della macchina', refill.basis === 'plan' ? 'Previsione calcolata sui momenti vincenti del piano.' : 'Stima: piano non ancora generato.');
  kv([
    ['Regola di refill', rule],
    ['Registrazione dei carichi', contest.auto_refill ? 'non necessaria: refill secondo il piano' : 'carichi registrati dall’operatore'],
    [multi ? 'Capienza piste dei premi' : 'Capienza macchina', `${num(refill.machine.capacity)} pezzi`],
    [refill.tracked ? 'Scorta attuale' : 'Scorta stimata', `${num(refill.stock)} pezzi`],
    ['Refill previsti', `${num(refill.refill_count)} (${num(refill.refill_pieces)} pezzi)`],
  ]);
  for (const w of refill.warnings) {
    doc.font('Helvetica').fontSize(8.5).fillColor(C.warn).text(t(`! ${w}`), L, doc.y, { width: W });
  }
  const initial = multi
    ? refill.groups.filter((g) => g.initial_load).map((g) => ['0', `Carico iniziale ${g.prize.name}`, `prima del ${date(g.initial_load.before)}`, '-', '0', num(g.initial_load.quantity)])
    : refill.initial_load
      ? [['0', 'Carico iniziale', `prima del ${date(refill.initial_load.before)}`, '-', '0', num(refill.initial_load.quantity)]]
      : [];
  const visits = [
    ...initial,
    ...refill.visits.map((v) => [
      String(v.n),
      `${v.urgent ? 'Refill urgente' : 'Refill'}${multi ? ` ${v.prize}` : ''}`,
      dateTime(v.trigger_at),
      v.deadline_at ? dateTime(v.deadline_at) : '-',
      num(v.stock_before),
      num(v.quantity),
    ]),
  ];
  doc.moveDown(0.3);
  table(
    [
      { label: '#', width: 0.5 },
      { label: 'Intervento', width: multi ? 3.2 : 2 },
      { label: 'Quando', width: 2.2 },
      { label: 'Entro', width: 2.2 },
      { label: 'Scorta', width: 1.2, align: 'right' },
      { label: 'Da caricare', width: 1.4, align: 'right' },
    ],
    visits,
    { fontSize: 8, empty: 'Nessun refill necessario fino alla fine del concorso.' },
  );
  if (refill.loads.length) {
    subheading('Carichi registrati');
    const KIND = { load: 'Carico iniziale', refill: 'Refill', adjust: 'Rettifica' };
    table(
      [{ label: 'Data', width: 2 }, { label: 'Tipo', width: 2 }, { label: 'Premio', width: 2 }, { label: 'Pezzi', width: 1, align: 'right' }, { label: 'Nota', width: 3 }, { label: 'Operatore', width: 1.5 }],
      refill.loads.slice().reverse().map((l) => [dateTime(l.at), KIND[l.kind], l.prize ?? '-', l.quantity > 0 ? `+${l.quantity}` : String(l.quantity), l.note, l.actor]),
      { fontSize: 8 },
    );
  }

  // ---------- Piè di pagina ----------
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    const y = doc.page.height - 36;
    doc.page.margins.bottom = 0; // permette di scrivere nel margine senza creare pagine nuove
    doc.moveTo(L, y - 6).lineTo(L + W, y - 6).lineWidth(0.5).strokeColor(C.line).stroke();
    doc.font('Helvetica').fontSize(7.5).fillColor(C.dim);
    doc.text(t(`${contest.code} - ${contest.name}  ·  generato il ${dateTime(now)}`), L, y, { width: W * 0.75, lineBreak: false });
    doc.text(`Pagina ${i - range.start + 1} di ${range.count}`, L, y, { width: W, align: 'right', lineBreak: false });
  }
  doc.end();
}
