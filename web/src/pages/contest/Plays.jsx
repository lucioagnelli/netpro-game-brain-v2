import { useEffect, useState } from 'react';
import { Stack, Group, SegmentedControl, TextInput, Button, Table, Text, Menu, ActionIcon, Badge, Alert, Collapse } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconFileSpreadsheet, IconDots, IconCheck, IconX, IconClock, IconSearch, IconHandClick } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, MapBadge, Pager } from '../../components/ui.jsx';
import { fmtDateTime, RESULT, DELIVERY, REJECT_REASON } from '../../format.js';

export default function Plays({ contest }) {
  const multi = contest.prize_mode === 'multi';
  const id = String(contest.id);
  const [result, setResult] = useState('');
  const [date, setDate] = useState(null);
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [manual, setManual] = useState(false);
  const qs = new URLSearchParams({ page, pageSize: 50, result, date: date ?? '', q }).toString();
  const { data } = useApi(['contest', id, 'plays', qs], `/contests/${id}/plays?${qs}`);
  useEffect(() => setPage(1), [result, date, q]);

  const delivery = useAction({ invalidate: [['contest', id], ['dashboard']], success: 'Consegna aggiornata' });
  const setDelivery = (p, status) => delivery.mutate({ path: `/plays/${p.id}/delivery`, body: { status } });

  return (
    <Stack>
      <Section
        title="Registro giocate"
        description="Ogni tentativo di gioco con data, ora, codice ed esito. Si aggiorna in tempo reale."
        right={
          <Group gap="xs">
            <Button variant="subtle" leftSection={<IconHandClick size={16} />} onClick={() => setManual((m) => !m)} disabled={contest.status !== 'running'}>
              Giocata manuale
            </Button>
            <Button component="a" href={`/api/contests/${id}/plays.xlsx`} download variant="light" leftSection={<IconFileSpreadsheet size={16} />}>
              Esporta Excel
            </Button>
          </Group>
        }
      >
        <Collapse in={manual}>
          <ManualPlay contestId={id} />
        </Collapse>
        <Group gap="sm" mb="sm" wrap="wrap">
          <SegmentedControl
            size="xs"
            value={result}
            onChange={setResult}
            data={[
              { value: '', label: 'Tutte' },
              { value: 'win', label: 'Vinte' },
              { value: 'lose', label: 'Non vinte' },
              { value: 'rejected', label: 'Rifiutate' },
              { value: 'pending', label: 'Da consegnare' },
            ]}
          />
          <DatePickerInput size="xs" placeholder="Giorno" value={date} onChange={setDate} clearable minDate={contest.start_date} maxDate={contest.end_date} defaultDate={contest.start_date} valueFormat="DD/MM/YYYY" w={130} />
          <TextInput size="xs" placeholder="Cerca codice" leftSection={<IconSearch size={14} />} value={q} onChange={(e) => setQ(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))} w={150} />
        </Group>
        <Table.ScrollContainer minWidth={800}>
          <Table striped highlightOnHover verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>N.</Table.Th>
                <Table.Th>Data e ora</Table.Th>
                <Table.Th>Codice</Table.Th>
                <Table.Th>Esito</Table.Th>
                {multi && <Table.Th>Premio</Table.Th>}
                <Table.Th>Momento vincente</Table.Th>
                <Table.Th>Consegna</Table.Th>
                <Table.Th>Origine</Table.Th>
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data?.rows.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={multi ? 9 : 8}>
                    <Text c="dimmed" ta="center" py="md">
                      Nessuna giocata.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {data?.rows.map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td c="dimmed">{p.id}</Table.Td>
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(p.played_at)}</Table.Td>
                  <Table.Td className="mono">{p.code}</Table.Td>
                  <Table.Td>
                    <MapBadge map={RESULT} value={p.result} />
                    {p.reason && (
                      <Text size="xs" c="red">
                        {REJECT_REASON[p.reason] ?? p.reason}
                      </Text>
                    )}
                  </Table.Td>
                  {multi && <Table.Td>{p.prize ?? ''}</Table.Td>}
                  <Table.Td className="mono">{p.win_at ? fmtDateTime(p.win_at) : ''}</Table.Td>
                  <Table.Td>
                    {p.delivery && <MapBadge map={DELIVERY} value={p.delivery} />}
                    {p.slot_code && (
                      <Badge variant="outline" size="sm" ml={4}>
                        pista {p.slot_code}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td c="dimmed">{p.source}</Table.Td>
                  <Table.Td>
                    {p.result === 'win' && (
                      <Menu position="bottom-end">
                        <Menu.Target>
                          <ActionIcon variant="subtle" aria-label="Consegna">
                            <IconDots size={16} />
                          </ActionIcon>
                        </Menu.Target>
                        <Menu.Dropdown>
                          <Menu.Label>Consegna del premio</Menu.Label>
                          <Menu.Item leftSection={<IconCheck size={14} />} onClick={() => setDelivery(p, 'delivered')}>
                            Consegnato
                          </Menu.Item>
                          <Menu.Item leftSection={<IconClock size={14} />} onClick={() => setDelivery(p, 'pending')}>
                            In attesa
                          </Menu.Item>
                          <Menu.Item color="red" leftSection={<IconX size={14} />} onClick={() => setDelivery(p, 'failed')}>
                            Non riuscito
                          </Menu.Item>
                        </Menu.Dropdown>
                      </Menu>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Pager data={data} page={page} setPage={setPage} />
      </Section>
    </Stack>
  );
}

function ManualPlay({ contestId }) {
  const [code, setCode] = useState('');
  const [last, setLast] = useState(null);
  const play = useAction({
    path: '/play',
    invalidate: [['contest', contestId], ['dashboard'], ['contests']],
    onSuccess: (r) => {
      setLast(r);
      setCode('');
    },
  });
  return (
    <Alert color="orange" mb="md" title="Giocata manuale (reale)">
      <Text size="sm" mb="xs">
        Esegue una giocata vera con un codice, come farà la macchina: consuma il codice e, se c'è un momento vincente scaduto, assegna il premio. Utile per prove sul posto o
        per gestire un cliente in caso di guasto.
      </Text>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          play.mutate({ body: { code } });
        }}
      >
        <Group align="flex-end">
          <TextInput label="Codice" value={code} onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))} className="mono" w={140} />
          <Button type="submit" color="orange" loading={play.isPending} disabled={code.length !== 6}>
            Gioca
          </Button>
          {last && (
            <Badge size="lg" color={RESULT[last.result].color}>
              {RESULT[last.result].label}
              {last.reason ? `: ${REJECT_REASON[last.reason]}` : ''}
            </Badge>
          )}
        </Group>
      </form>
    </Alert>
  );
}
