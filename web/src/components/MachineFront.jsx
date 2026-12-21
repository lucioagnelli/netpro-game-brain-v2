import { useApi } from '../api.js';
import MachineFrontView from './MachineFrontView.jsx';

/** Macchina vista di fronte (dashboard). Senza concorso in corso le piste mostrano solo i posti. */
export default function MachineFront({ highlight = null }) {
  const { data: machine } = useApi(['machine'], '/machine');
  const { data: stock } = useApi(['dashboard', 'slot-stock'], '/machine/stock', { refetchInterval: 30_000 });
  const { data: ts } = useApi(['touchscreen'], '/touchscreen', { refetchInterval: 15_000 });
  if (!machine) return null;
  const st = stock?.stock;
  const slots = st?.slots ?? (machine.slots ?? []).map((s) => ({ ...s, idle: true, used: false, stock: null }));
  return <MachineFrontView rows={st?.rows ?? machine.rows} cols={st?.cols ?? machine.cols} slots={slots} kiosk={ts} highlight={highlight} />;
}
