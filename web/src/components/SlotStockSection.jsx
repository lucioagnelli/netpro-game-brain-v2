import { Badge, Group, Text } from '@mantine/core';
import { useApi } from '../api.js';
import { Section } from './ui.jsx';
import StockGrid from './StockGrid.jsx';
import { fmtNum } from '../format.js';

/**
 * Premi rimasti in ogni pista: del concorso indicato oppure (senza contestId) di quello in corso.
 * Si aggiorna con le giocate (eventi in tempo reale) e comunque ogni 30 secondi.
 */
export default function SlotStockSection({ contestId = null }) {
  const key = contestId ? ['contest', String(contestId), 'slot-stock'] : ['dashboard', 'slot-stock'];
  const { data } = useApi(key, `/machine/stock${contestId ? `?contest=${contestId}` : ''}`, { refetchInterval: 30_000 });
  if (!data) return null;
  const st = data.stock;
  if (!st) {
    return (
      <Section title="Premi nelle piste">
        <Text size="sm" c="dimmed">
          Oggi non c&apos;è un concorso in corso: le scorte delle piste si vedono nella scheda Refill di ogni concorso.
        </Text>
      </Section>
    );
  }
  const t = st.totals;
  return (
    <Section
      title={contestId ? 'Premi nelle piste' : `Premi nelle piste · ${st.contest.name}`}
      description={
        st.tracked
          ? 'Ricostruite dai carichi registrati (i pezzi si distribuiscono in modo uniforme tra le piste, partendo dalle più vuote) meno i premi erogati da ciascuna pista.'
          : st.untracked && t.capacity
            ? `Scorta da registrare per ${st.untracked} piste (?): registra il carico iniziale nella scheda Refill del concorso.`
            : ''
      }
      right={
        <Group gap={6}>
          {st.untracked > 0 && st.untracked === st.slots.filter((x) => x.used).length ? (
            <Badge variant="light" color="gray" size="lg">
              Scorta da registrare
            </Badge>
          ) : (
            <Badge variant="light" color="teal" size="lg">
              {fmtNum(t.stock)} / {fmtNum(t.capacity)} premi
            </Badge>
          )}
          {t.low > 0 && (
            <Badge variant="light" color="orange" size="lg">
              {t.low} quasi vuote
            </Badge>
          )}
          {t.empty > 0 && (
            <Badge variant="filled" color="red" size="lg">
              {t.empty} vuote
            </Badge>
          )}
        </Group>
      }
    >
      <StockGrid rows={st.rows} cols={st.cols} slots={st.slots} />
    </Section>
  );
}
