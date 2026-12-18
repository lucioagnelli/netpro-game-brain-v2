import dayjs from 'dayjs';

export const WEEKDAYS = ['', 'Lunedì', 'Martedì', 'Mercoledì', 'Giovedì', 'Venerdì', 'Sabato', 'Domenica'];
export const WEEKDAYS_SHORT = ['', 'Lun', 'Mar', 'Mer', 'Gio', 'Ven', 'Sab', 'Dom'];

export const fmtDate = (d) => (d ? dayjs(d).format('DD/MM/YYYY') : '—');
export const fmtDay = (d) => (d ? dayjs(d).format('ddd D MMM') : '—');
export const fmtDateTime = (d) => (d ? dayjs(d.replace(' ', 'T')).format('DD/MM/YYYY HH:mm:ss') : '—');
export const fmtTime = (d) => (d ? d.slice(11, 19) : '—');
export const fmtNum = (n) => (n == null ? '—' : Number(n).toLocaleString('it-IT'));
export const fmtPct = (n) => `${(n * 100).toLocaleString('it-IT', { maximumFractionDigits: 1 })}%`;
export const fmtDuration = (sec) => {
  if (!sec) return '—';
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  return m ? `${h}h ${m}m` : `${h}h`;
};

export const CONTEST_STATUS = {
  draft: { label: 'Bozza', color: 'gray' },
  scheduled: { label: 'Programmato', color: 'blue' },
  running: { label: 'In corso', color: 'teal' },
  ended: { label: 'Concluso', color: 'dark' },
};

export const RESULT = {
  win: { label: 'Vinto', color: 'teal' },
  lose: { label: 'Non vinto', color: 'gray' },
  rejected: { label: 'Rifiutato', color: 'red' },
};

export const DELIVERY = {
  pending: { label: 'In attesa', color: 'yellow' },
  delivered: { label: 'Consegnato', color: 'teal' },
  failed: { label: 'Non riuscito', color: 'red' },
};

export const MOMENT = {
  won: { label: 'Vinto', color: 'teal' },
  due: { label: 'In attesa di giocata', color: 'orange' },
  expired: { label: 'Scaduto', color: 'gray' },
  future: { label: 'Futuro', color: 'blue' },
};

export const REJECT_REASON = {
  CODE_FORMAT: 'Formato non valido',
  CODE_INVALID: 'Codice inesistente',
  CODE_USED: 'Codice già usato',
  CODE_VOID: 'Codice annullato',
};
