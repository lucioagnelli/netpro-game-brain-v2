import dayjs from 'dayjs';

/** Pagine del touchscreen (stato in tempo reale). */
export const KIOSK_SCREENS = {
  boot: 'Avvio',
  cover: 'Copertina',
  entry: 'Inserimento del codice',
  checking: 'Verifica della giocata',
  invalid: 'Codice non valido',
  locked: 'Bloccato (troppi codici errati)',
  win: 'HAI VINTO',
  lose: 'NON HAI VINTO',
  error: 'Errore: rivolgersi al personale',
  offline: 'Fuori servizio',
  maintenance: 'Manutenzione',
  simulation: 'Simulazione',
};
export function kioskScreenLabel(s) {
  if (!s) return null;
  let t = KIOSK_SCREENS[s.name] ?? s.name;
  if (s.name === 'win') t += s.delivery === 'delivered' || s.detail === 'delivered' ? ' · premio erogato' : ' · erogazione in corso';
  if (['offline', 'maintenance', 'simulation'].includes(s.name) && s.detail) t += ` · ${s.detail}`;
  if (s.name === 'error' && s.detail === 'delivery') t = 'Errore di erogazione: rivolgersi al personale';
  if (s.video) t += ' (video)';
  return t;
}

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
