import { useState } from 'react';
import { Alert, Button, Group, Select, Stack, Text, Badge } from '@mantine/core';
import { Link } from 'react-router';
import { IconTool } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section } from './ui.jsx';
import { fmtDateTime } from '../format.js';

const INV = [['maintenance'], ['touchscreen'], ['slot-test'], ['dashboard']];
const durationLabel = (m) => (m === 0 ? 'Finché non viene disattivata' : m < 60 ? `${m} minuti` : `${m / 60} ${m === 60 ? 'ora' : 'ore'}`);
const untilText = (m) =>
  m.until ? `fino alle ${m.until.slice(11, 16)}${m.until.slice(0, 10) !== m.since?.slice(0, 10) ? ` del ${m.until.slice(8, 10)}/${m.until.slice(5, 7)}` : ''}` : 'senza scadenza';

export function useMe() {
  return useApi(['me'], '/auth/me', { staleTime: Infinity }).data?.user ?? null;
}

/** Avviso sempre visibile con la macchina in manutenzione (il gioco è sospeso). */
export function MaintenanceBanner() {
  const { data: m } = useApi(['maintenance'], '/maintenance', { refetchInterval: 30_000 });
  const me = useMe();
  const stop = useAction({ method: 'DELETE', path: '/maintenance', invalidate: INV, success: 'Modalità manutenzione terminata: il gioco riprende' });
  if (!m?.active) return null;
  return (
    <Alert color="orange" variant="filled" icon={<IconTool size={18} />} mb="md">
      <Group justify="space-between" gap="xs">
        <Text size="sm">
          <b>Macchina in manutenzione</b> {untilText(m)} (attivata da {m.by}): il gioco è sospeso, il touchscreen mostra le funzioni di manutenzione.
        </Text>
        <Group gap="xs">
          <Button size="compact-sm" variant="white" color="orange" component={Link} to="/macchina">
            Apri Macchina
          </Button>
          {me?.role === 'admin' && (
            <Button size="compact-sm" variant="white" color="dark" loading={stop.isPending} onClick={() => stop.mutate()}>
              Termina
            </Button>
          )}
        </Group>
      </Group>
    </Alert>
  );
}

/** Pagina Macchina: attivazione della modalità manutenzione (solo amministratori). */
export function MaintenanceSection() {
  const { data: m } = useApi(['maintenance'], '/maintenance');
  const me = useMe();
  const [minutes, setMinutes] = useState('60');
  const start = useAction({ path: '/maintenance', invalidate: INV, success: (r) => `Modalità manutenzione attiva ${untilText(r)}` });
  const stop = useAction({ method: 'DELETE', path: '/maintenance', invalidate: INV, success: 'Modalità manutenzione terminata: il gioco riprende' });
  if (!m) return null;
  const admin = me?.role === 'admin';
  return (
    <Section
      title={
        <Group gap="xs">
          Modalità manutenzione
          {m.active ? (
            <Badge color="orange">Attiva</Badge>
          ) : (
            <Badge color="gray" variant="light">
              Non attiva
            </Badge>
          )}
        </Group>
      }
      description="Il touchscreen mostra le funzioni di manutenzione: test delle piste, impostazione delle piste, giacenze e selezione manuale. Si può attivare anche con un concorso in corso: il gioco è sospeso, il concorso non viene toccato."
    >
      <Stack>
        {m.active && (
          <Text size="sm">
            Attivata da <b>{m.by}</b> il {fmtDateTime(m.since)}, {untilText(m)}. Dal touchscreen si può uscire con il pulsante «Esci».
          </Text>
        )}
        {admin ? (
          <Group align="flex-end">
            <Select
              label={m.active ? 'Prolunga' : 'Durata'}
              value={minutes}
              onChange={(x) => setMinutes(x)}
              allowDeselect={false}
              data={m.durations.map((d) => ({ value: String(d), label: durationLabel(d) }))}
              w={260}
            />
            <Button color="orange" leftSection={<IconTool size={16} />} loading={start.isPending} onClick={() => start.mutate({ body: { minutes: Number(minutes) } })}>
              {m.active ? 'Prolunga' : 'Attiva la manutenzione'}
            </Button>
            {m.active && (
              <Button variant="default" loading={stop.isPending} onClick={() => stop.mutate()}>
                Termina
              </Button>
            )}
          </Group>
        ) : (
          <Alert color="gray">Solo un amministratore del gestionale può attivare o terminare la modalità manutenzione.</Alert>
        )}
      </Stack>
    </Section>
  );
}
