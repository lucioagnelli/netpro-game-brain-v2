import { useState } from 'react';
import { Alert, Badge, Button, Code, Group, NumberInput, SegmentedControl, Select, SimpleGrid, Stack, Table, Text, TextInput, Tooltip } from '@mantine/core';
import { IconFlask, IconPlayerPlay, IconPlayerStop, IconPlus, IconBan, IconTrash, IconInfoCircle, IconAlertTriangle } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, ConfirmButton } from '../../components/ui.jsx';
import { fmtDateTime, fmtTime } from '../../format.js';

const RESULT = { win: ['Vinto', 'teal'], lose: ['Non vinto', 'gray'], rejected: ['Rifiutato', 'red'] };
const DELIVERY = { pending: ['In erogazione', 'yellow'], delivered: ['Erogato', 'teal'], failed: ['Non riuscita', 'red'] };

/**
 * Prove di gioco: modalità prova del touchscreen e codici di servizio. Le prove sono registrate a parte
 * e non toccano codici dei clienti, piano vincite, scorte e statistiche.
 */
export default function Tests({ contest }) {
  const id = String(contest.id);
  const { data } = useApi(['contest', id, 'service'], `/contests/${id}/service`);
  const { data: tm } = useApi(['test-mode'], '/test-mode', { refetchInterval: 15_000 });
  if (!data || !tm) return null;
  // La prova segue il modo di gioco del concorso: con codici di servizio oppure con un tocco.
  const codes = contest.use_codes !== false;
  return (
    <Stack>
      {codes ? (
        <Alert color="indigo" variant="light" icon={<IconInfoCircle size={18} />}>
          Le prove usano <b>codici di servizio</b>, separati da quelli dei clienti: non bruciano codici, non usano i momenti vincenti del piano e non contano nelle statistiche né
          nelle scorte delle piste. Il premio erogato durante una prova va <b>rimesso nella sua pista</b>. I codici di servizio funzionano solo con la modalità prova attiva.
        </Alert>
      ) : (
        <Alert color="indigo" variant="light" icon={<IconInfoCircle size={18} />}>
          Il concorso <b>non usa codici</b>: anche in modalità prova la giocata parte <b>con un tocco dello schermo</b>, con l&apos;esito scelto qui sotto. Le prove non usano i
          momenti vincenti del piano e non contano nelle statistiche né nelle scorte delle piste. Il premio erogato durante una prova va <b>rimesso nella sua pista</b>.
        </Alert>
      )}
      <TestMode contest={contest} tm={tm} codes={codes} />
      {codes && (
        <SimpleGrid cols={{ base: 1, lg: 2 }}>
          <NewBatch contest={contest} />
          <Batches contest={contest} batches={data.batches} outcomes={data.outcomes} />
        </SimpleGrid>
      )}
      <ServicePlays plays={data.plays} />
    </Stack>
  );
}

const OUTCOME_OPTIONS = [
  { value: 'win', label: 'Vince sempre (prova l’erogazione)' },
  { value: 'lose', label: 'Non vince mai (prova la schermata “ritenta”)' },
  { value: 'alternate', label: 'Alterna vincita e non vincita' },
];

function TestMode({ contest, tm, codes }) {
  const [minutes, setMinutes] = useState('30');
  const [outcome, setOutcome] = useState('win');
  const [prizeId, setPrizeId] = useState(null);
  const multi = contest.prize_mode === 'multi';
  const { data: prizes } = useApi(['contest', String(contest.id), 'prizes'], `/contests/${contest.id}/prizes`, { enabled: multi && !codes });
  const inv = [['test-mode'], ['contest', String(contest.id)]];
  const start = useAction({ path: `/contests/${contest.id}/test-mode`, invalidate: inv, success: 'Modalità prova attivata' });
  const stop = useAction({ method: 'DELETE', path: '/test-mode', invalidate: inv, success: 'Modalità prova terminata' });
  const here = tm.active && tm.contest_id === contest.id;
  const running = contest.status === 'running';
  return (
    <Section
      title="Modalità prova del touchscreen"
      description={
        codes
          ? "Il touchscreen gioca su questo concorso anche prima dell'inizio o fuori orario, accetta solo codici di servizio e mostra la scritta MODALITÀ PROVA. Si chiude da sola alla scadenza."
          : "Il touchscreen gioca su questo concorso anche prima dell'inizio o fuori orario: si tocca lo schermo e la giocata ha l'esito scelto qui. Mostra la scritta MODALITÀ PROVA e si chiude da sola alla scadenza."
      }
    >
      {tm.active ? (
        <Group justify="space-between">
          <Group gap="sm">
            <Badge color="orange" size="lg" leftSection={<IconFlask size={14} />}>
              Attiva fino alle {tm.until.slice(11, 16)}
            </Badge>
            <Text size="sm" c="dimmed">
              {here ? `avviata da ${tm.started_by ?? '—'} alle ${tm.started_at.slice(11, 16)}` : `sul concorso "${tm.contest_name}"`}
              {tm.outcome_text && ` · con un tocco: ${tm.outcome_text.toLowerCase()}${tm.prize_name ? ` (${tm.prize_name})` : ''}`}
            </Text>
          </Group>
          <Button color="orange" leftSection={<IconPlayerStop size={16} />} loading={stop.isPending} onClick={() => stop.mutate()}>
            Termina la prova
          </Button>
        </Group>
      ) : (
        <Stack gap="sm">
          {running && (
            <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
              {codes
                ? 'Il concorso è in corso: durante la prova i clienti non possono giocare (i loro codici vengono rifiutati senza essere bruciati).'
                : 'Il concorso è in corso: durante la prova le giocate dal touchscreen sono di prova, i clienti non possono giocare.'}
            </Alert>
          )}
          {!codes && (
            <SimpleGrid cols={{ base: 1, sm: multi ? 2 : 1 }}>
              <Select label="Esito della giocata" value={outcome} onChange={(x) => setOutcome(x)} allowDeselect={false} data={OUTCOME_OPTIONS} />
              {multi && (
                <Select
                  label="Premio da erogare"
                  description="A rotazione: ogni vincita di prova usa il premio provato meno volte."
                  placeholder="A rotazione tra tutti i premi"
                  clearable
                  value={prizeId}
                  onChange={setPrizeId}
                  data={(prizes?.prizes ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
                />
              )}
            </SimpleGrid>
          )}
          <Group>
            <SegmentedControl
              value={minutes}
              onChange={setMinutes}
              data={[
                { value: '15', label: '15 min' },
                { value: '30', label: '30 min' },
                { value: '60', label: '1 ora' },
                { value: '120', label: '2 ore' },
              ]}
            />
            <ConfirmButton
              color="orange"
              leftSection={<IconPlayerPlay size={16} />}
              title="Attivare la modalità prova?"
              message={`Per ${minutes} minuti ${codes ? 'il touchscreen accetterà solo codici di servizio' : 'ogni tocco sul touchscreen sarà una giocata di prova'}${running ? ' e i clienti non potranno giocare' : ''}.`}
              confirmLabel="Attiva"
              loading={start.isPending}
              onConfirm={() => start.mutate({ body: { minutes: Number(minutes), ...(codes ? {} : { outcome, prize_id: prizeId }) } })}
            >
              Attiva la modalità prova
            </ConfirmButton>
          </Group>
        </Stack>
      )}
    </Section>
  );
}

function NewBatch({ contest }) {
  const [v, setV] = useState({ label: '', quantity: 3, outcome: 'win', prize_id: null });
  const multi = contest.prize_mode === 'multi';
  const { data: prizes } = useApi(['contest', String(contest.id), 'prizes'], `/contests/${contest.id}/prizes`, { enabled: multi });
  const create = useAction({
    path: `/contests/${contest.id}/service/batches`,
    invalidate: [['contest', String(contest.id)]],
    success: 'Lotto di servizio creato',
    onSuccess: () => setV((s) => ({ ...s, label: '' })),
  });
  return (
    <Section title="Nuovo lotto di codici di servizio" description="Pochi codici, riutilizzabili, da dare a tecnici e hostess per le prove.">
      <Stack gap="sm">
        <SimpleGrid cols={2}>
          <TextInput
            label="Nome"
            placeholder="es. Tecnici installazione"
            value={v.label}
            onChange={(e) => {
              const x = e.currentTarget.value;
              setV((s) => ({ ...s, label: x }));
            }}
          />
          <NumberInput label="Quanti codici" min={1} max={50} value={v.quantity} onChange={(x) => setV((s) => ({ ...s, quantity: x }))} />
        </SimpleGrid>
        <Select label="Esito della giocata" value={v.outcome} onChange={(x) => setV((s) => ({ ...s, outcome: x }))} allowDeselect={false} data={OUTCOME_OPTIONS} />
        {multi && (
          <Select
            label="Premio da erogare"
            description="A rotazione: ogni vincita di prova usa il premio provato meno volte."
            placeholder="A rotazione tra tutti i premi"
            clearable
            value={v.prize_id}
            onChange={(x) => setV((s) => ({ ...s, prize_id: x }))}
            data={(prizes?.prizes ?? []).map((p) => ({ value: String(p.id), label: p.name }))}
          />
        )}
        <Group justify="flex-end">
          <Button leftSection={<IconPlus size={16} />} loading={create.isPending} onClick={() => create.mutate({ body: v })}>
            Crea lotto
          </Button>
        </Group>
      </Stack>
    </Section>
  );
}

function Batches({ contest, batches, outcomes }) {
  const inv = [['contest', String(contest.id)]];
  const voidB = useAction({ invalidate: inv, success: 'Lotto annullato' });
  const del = useAction({ method: 'DELETE', invalidate: inv, success: 'Lotto eliminato' });
  return (
    <Section title="Lotti di servizio" description="I codici non vengono bruciati: si possono usare più volte finché il lotto non è annullato.">
      {batches.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nessun lotto di servizio.
        </Text>
      ) : (
        <Stack gap="md">
          {batches.map((b) => (
            <div key={b.id}>
              <Group justify="space-between" mb={4}>
                <Group gap="xs">
                  <Text fw={600} td={b.void ? 'line-through' : undefined}>
                    {b.label}
                  </Text>
                  <Badge variant="light" color={b.outcome === 'win' ? 'teal' : b.outcome === 'lose' ? 'gray' : 'indigo'}>
                    {outcomes[b.outcome]}
                  </Badge>
                  {b.prize_name && <Badge variant="outline">{b.prize_name}</Badge>}
                  {b.void && <Badge color="red">Annullato</Badge>}
                </Group>
                <Group gap={4}>
                  {!b.void && (
                    <Tooltip label="Annulla: i codici smettono di funzionare">
                      <Button
                        size="compact-sm"
                        variant="subtle"
                        color="orange"
                        leftSection={<IconBan size={14} />}
                        onClick={() => voidB.mutate({ path: `/contests/${contest.id}/service/batches/${b.id}/void` })}
                      >
                        Annulla
                      </Button>
                    </Tooltip>
                  )}
                  <ConfirmButton
                    size="compact-sm"
                    variant="subtle"
                    leftSection={<IconTrash size={14} />}
                    title="Eliminare il lotto?"
                    message="I codici vengono cancellati; le giocate di prova restano nel registro."
                    confirmLabel="Elimina"
                    onConfirm={() => del.mutate({ path: `/contests/${contest.id}/service/batches/${b.id}` })}
                  >
                    Elimina
                  </ConfirmButton>
                </Group>
              </Group>
              <Group gap={6}>
                {b.codes.map((c) => (
                  <Tooltip key={c.code} label={c.uses ? `Usato ${c.uses} volte, l'ultima il ${fmtDateTime(c.last_used_at)}` : 'Mai usato'}>
                    <Code fz="md" c={b.void ? 'dimmed' : undefined}>
                      {c.code}
                      {c.uses > 0 && (
                        <Text span size="xs" c="dimmed">
                          {' '}
                          ×{c.uses}
                        </Text>
                      )}
                    </Code>
                  </Tooltip>
                ))}
              </Group>
              <Text size="xs" c="dimmed" mt={2}>
                Creato il {fmtDateTime(b.created_at)} da {b.created_by ?? '—'}
              </Text>
            </div>
          ))}
        </Stack>
      )}
    </Section>
  );
}

function ServicePlays({ plays }) {
  return (
    <Section title="Giocate di prova" description="Registro delle prove (ultime 300). Non compaiono tra le giocate dei clienti né nelle statistiche.">
      {plays.length === 0 ? (
        <Text size="sm" c="dimmed">
          Nessuna giocata di prova.
        </Text>
      ) : (
        <Table.ScrollContainer minWidth={760}>
          <Table striped fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>N.</Table.Th>
                <Table.Th>Data e ora</Table.Th>
                <Table.Th>Codice</Table.Th>
                <Table.Th>Lotto</Table.Th>
                <Table.Th>Esito</Table.Th>
                <Table.Th>Premio</Table.Th>
                <Table.Th>Erogazione</Table.Th>
                <Table.Th>Pista</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {plays.map((p) => {
                const r = RESULT[p.result];
                const d = p.delivery ? DELIVERY[p.delivery] : null;
                return (
                  <Table.Tr key={p.id}>
                    <Table.Td className="mono">T{p.id}</Table.Td>
                    <Table.Td>
                      {p.played_at.slice(0, 10).split('-').reverse().join('/')} {fmtTime(p.played_at)}
                    </Table.Td>
                    <Table.Td className="mono">{p.code || '—'}</Table.Td>
                    <Table.Td>{p.batch_label ?? (p.code ? '—' : 'tocco')}</Table.Td>
                    <Table.Td>
                      <Badge variant="light" color={r[1]}>
                        {r[0]}
                      </Badge>
                      {p.reason_text && (
                        <Text size="xs" c="dimmed">
                          {p.reason_text}
                        </Text>
                      )}
                    </Table.Td>
                    <Table.Td>{p.prize_name ?? (p.result === 'win' ? 'Premio unico' : '—')}</Table.Td>
                    <Table.Td>
                      {d ? (
                        <Tooltip label={p.note ?? ''} disabled={!p.note}>
                          <Badge variant="light" color={d[1]}>
                            {d[0]}
                          </Badge>
                        </Tooltip>
                      ) : (
                        '—'
                      )}
                    </Table.Td>
                    <Table.Td className="mono">{p.slot_code ?? '—'}</Table.Td>
                  </Table.Tr>
                );
              })}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      )}
    </Section>
  );
}
