import { useState } from 'react';
import { Alert, Badge, Button, Group, MultiSelect, NumberInput, Progress, SegmentedControl, SimpleGrid, Stack, Text, Tooltip } from '@mantine/core';
import { IconPlayerPlay, IconPlayerStop, IconInfoCircle, IconLock } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section, ConfirmButton } from '../components/ui.jsx';
import { fmtDateTime } from '../format.js';

const STATUS = { running: ['In corso', 'blue'], done: ['Completato', 'teal'], stopped: ['Interrotto', 'orange'], error: ['Interrotto per errore', 'red'] };

/** Test di laboratorio: erogazione sequenziale delle piste (solo senza concorsi in corso). */
export default function SlotTest({ machine }) {
  const { data } = useApi(['slot-test'], '/machine/slot-test', { refetchInterval: (q) => (q.state.data?.run?.status === 'running' ? 2000 : 15_000) });
  const [which, setWhich] = useState('all');
  const [codes, setCodes] = useState([]);
  const [pause, setPause] = useState(3);
  const [repeat, setRepeat] = useState(1);
  const inv = [['slot-test']];
  const start = useAction({ path: '/machine/slot-test', invalidate: inv, success: 'Test delle piste avviato' });
  const stop = useAction({ path: '/machine/slot-test/stop', invalidate: inv });
  if (!data) return null;
  const run = data.run;
  const running = run?.status === 'running';
  const enabled = machine.slots.filter((s) => s.enabled).map((s) => s.code);
  const chosen = which === 'all' ? enabled : enabled.filter((c) => codes.includes(c));
  const count = chosen.length * repeat;
  const byCode = new Map();
  for (const r of run?.results ?? []) {
    const prev = byCode.get(r.code);
    // Per pista conta l'esito peggiore delle ripetizioni.
    const rank = (x) => (!x ? -1 : !x.ok ? 3 : x.acked === false ? 2 : x.acked === true ? 0 : 1);
    if (rank(r) > rank(prev)) byCode.set(r.code, r);
  }
  const color = (r) => (!r.ok ? 'red' : r.acked === false ? 'yellow' : r.acked === true ? 'teal' : 'gray');

  return (
    <Section
      title="Test delle piste (laboratorio)"
      description="Eroga le piste una dopo l'altra, in ordine, per verificare il funzionamento della macchina. Si può avviare solo quando non ci sono concorsi in corso; ogni pista eroga davvero un prodotto."
      right={run && <Badge color={STATUS[run.status][1]} variant="light" size="lg">{STATUS[run.status][0]}</Badge>}
    >
      <Stack>
        {data.blocked && !running && (
          <Alert color="orange" icon={<IconLock size={16} />}>
            {data.blocked}
          </Alert>
        )}
        {!running && (
          <>
            <SimpleGrid cols={{ base: 1, sm: 3 }}>
              <Stack gap={4}>
                <Text size="sm" fw={500}>
                  Piste
                </Text>
                <SegmentedControl value={which} onChange={setWhich} data={[{ value: 'all', label: `Tutte le attive (${enabled.length})` }, { value: 'pick', label: 'Scegli' }]} />
              </Stack>
              <NumberInput label="Pausa tra due erogazioni (secondi)" min={1} max={60} value={pause} onChange={(v) => setPause(Number(v) || 1)} />
              <NumberInput label="Erogazioni per pista" min={1} max={10} value={repeat} onChange={(v) => setRepeat(Number(v) || 1)} />
            </SimpleGrid>
            {which === 'pick' && <MultiSelect label="Piste da provare" data={enabled} value={codes} onChange={setCodes} searchable clearable placeholder="es. 11, 12, 38" />}
            <Group justify="space-between">
              <Text size="sm" c="dimmed">
                {count} erogazioni · durata circa {Math.ceil((count * (pause + 2)) / 60)} min
              </Text>
              <ConfirmButton
                color="indigo"
                leftSection={<IconPlayerPlay size={16} />}
                disabled={!!data.blocked || count === 0}
                loading={start.isPending}
                title="Avviare il test delle piste?"
                message={`La macchina erogherà ${count} prodotti, una pista alla volta (pausa di ${pause} s). Assicurati che lo sportello di ritiro sia libero.`}
                confirmLabel="Avvia il test"
                onConfirm={() => start.mutate({ body: { codes: which === 'all' ? [] : chosen, pause_s: pause, repeat } })}
              >
                Avvia test
              </ConfirmButton>
            </Group>
          </>
        )}
        {run && (
          <>
            <Group justify="space-between">
              <Text size="sm">
                {running ? (run.current ? `Erogazione dalla pista ${run.current}…` : 'Pausa…') : `Avviato da ${run.actor} il ${fmtDateTime(run.started_at)}${run.note ? ` · ${run.note}` : ''}`}
              </Text>
              {running && (
                <Button color="red" variant="light" leftSection={<IconPlayerStop size={16} />} loading={stop.isPending} onClick={() => stop.mutate()}>
                  Ferma
                </Button>
              )}
            </Group>
            <Progress value={(run.done / run.total) * 100} animated={running} size="lg" />
            <Text size="xs" c="dimmed">
              {run.done} / {run.total} erogazioni
            </Text>
            {byCode.size > 0 && (
              <Group gap={6}>
                {[...byCode.values()].map((r) => (
                  <Tooltip key={r.code} label={!r.ok ? `Non riuscita: ${r.error ?? 'errore'}` : r.acked === false ? 'Inviata, nessuna conferma dalla macchina' : r.acked ? `Confermata in ${r.ms} ms` : 'Inviata (conferma non attesa)'}>
                    <Badge color={color(r)} variant={run.current === r.code ? 'outline' : 'filled'} size="lg" radius="sm">
                      {r.code}
                    </Badge>
                  </Tooltip>
                ))}
              </Group>
            )}
            <Group gap="md">
              <Text size="xs">
                <Badge color="teal" size="xs" circle /> confermata
              </Text>
              <Text size="xs">
                <Badge color="yellow" size="xs" circle /> nessuna conferma
              </Text>
              <Text size="xs">
                <Badge color="red" size="xs" circle /> non riuscita
              </Text>
              <Text size="xs">
                <Badge color="gray" size="xs" circle /> conferma non attesa
              </Text>
            </Group>
          </>
        )}
        {!run && (
          <Alert color="gray" icon={<IconInfoCircle size={16} />}>
            Con la conferma della macchina attiva, una pista senza conferma (in giallo) indica un problema di erogazione o di comunicazione su quella pista.
          </Alert>
        )}
      </Stack>
    </Section>
  );
}
