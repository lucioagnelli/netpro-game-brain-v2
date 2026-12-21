import { useState } from 'react';
import { Alert, Stack, SimpleGrid, NumberInput, TextInput, Button, Group, Table, Text, Badge, Progress, Menu, ActionIcon } from '@mantine/core';
import { IconTicket, IconFileSpreadsheet, IconDots, IconBan, IconTrash, IconSearch, IconPlus } from '@tabler/icons-react';
import { api, useApi, useAction } from '../../api.js';
import { Section, StatCard, ConfirmModal } from '../../components/ui.jsx';
import { fmtNum, fmtDateTime, RESULT } from '../../format.js';

export default function Codes({ contest }) {
  const id = String(contest.id);
  const { data } = useApi(['contest', id, 'codes'], `/contests/${id}/codes`);
  const [quantity, setQuantity] = useState(1000);
  const [label, setLabel] = useState('');
  const inv = [['contest', id], ['dashboard']];
  const generate = useAction({
    path: `/contests/${id}/codes`,
    invalidate: inv,
    success: (b) => `${fmtNum(b.quantity)} codici generati (${b.label})`,
    onSuccess: () => setLabel(''),
  });
  const voidBatch = useAction({ invalidate: inv, success: (r) => `${fmtNum(r.voided)} codici annullati` });
  const delBatch = useAction({ method: 'DELETE', invalidate: inv, success: 'Lotto eliminato' });

  if (!data) return null;
  const s = data.summary;
  const ended = contest.status === 'ended';

  return (
    <Stack>
      {!contest.use_codes && (
        <Alert color="blue" icon={<IconTicket size={16} />}>
          Questo concorso non usa i codici: la giocata parte con un tocco dello schermo. Per usare i codici cambia «Avvio della giocata» nel Riepilogo.
        </Alert>
      )}
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Codici generati" value={fmtNum(s.total)} icon={IconTicket} />
        <StatCard label="Disponibili" value={fmtNum(s.available)} color="indigo" />
        <StatCard label="Usati" value={fmtNum(s.used)} hint={s.total ? `${((s.used / s.total) * 100).toFixed(1)}%` : undefined} color="teal" />
        <StatCard label="Annullati" value={fmtNum(s.void)} color="gray" />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Section title="Genera codici" description="Codici numerici di 6 cifre, casuali, univoci e monouso. Esclusi i codici facili da indovinare (111111, 123456…).">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              generate.mutate({ body: { quantity, label } });
            }}
          >
            <Group align="flex-end">
              <NumberInput label="Quantità" value={quantity} onChange={setQuantity} min={1} max={data.maxBatch} thousandSeparator="." decimalSeparator="," allowDecimal={false} w={160} required />
              <TextInput label="Nome del lotto" placeholder={`Lotto ${data.batches.length + 1}`} value={label} onChange={(e) => setLabel(e.currentTarget.value)} style={{ flex: 1 }} />
              <Button type="submit" leftSection={<IconPlus size={16} />} loading={generate.isPending} disabled={ended || !contest.use_codes}>
                Genera
              </Button>
            </Group>
          </form>
          <Text size="xs" c="dimmed" mt="xs">
            L'Excel ha la colonna Codice in formato testo, così gli zeri iniziali (es. 004219) restano intatti per l'app che distribuisce i codici.
          </Text>
        </Section>
        <Lookup contestId={id} />
      </SimpleGrid>

      <Section
        title="Lotti"
        right={
          s.total > 0 && (
            <Button component="a" href={`/api/contests/${id}/codes.xlsx`} download variant="light" leftSection={<IconFileSpreadsheet size={16} />}>
              Esporta tutti
            </Button>
          )
        }
      >
        {data.batches.length === 0 ? (
          <Text c="dimmed" size="sm">
            Nessun lotto generato.
          </Text>
        ) : (
          <Table.ScrollContainer minWidth={700}>
            <Table verticalSpacing="xs">
              <Table.Thead>
                <Table.Tr>
                  <Table.Th>Lotto</Table.Th>
                  <Table.Th>Creato</Table.Th>
                  <Table.Th ta="right">Codici</Table.Th>
                  <Table.Th w={220}>Utilizzo</Table.Th>
                  <Table.Th>Esportato</Table.Th>
                  <Table.Th />
                </Table.Tr>
              </Table.Thead>
              <Table.Tbody>
                {data.batches.map((b) => (
                  <Table.Tr key={b.id}>
                    <Table.Td>
                      <Text fw={600}>{b.label}</Text>
                      {b.voided_at && (
                        <Badge color="gray" size="xs">
                          annullato
                        </Badge>
                      )}
                    </Table.Td>
                    <Table.Td>
                      {fmtDateTime(b.created_at)}
                      <Text size="xs" c="dimmed">
                        {b.created_by}
                      </Text>
                    </Table.Td>
                    <Table.Td ta="right">{fmtNum(b.total)}</Table.Td>
                    <Table.Td>
                      <Progress.Root size="lg">
                        <Progress.Section value={(b.used / b.total) * 100} color="teal" />
                        <Progress.Section value={(b.void / b.total) * 100} color="gray" />
                      </Progress.Root>
                      <Text size="xs" c="dimmed">
                        {fmtNum(b.used)} usati · {fmtNum(b.available)} disponibili{b.void ? ` · ${fmtNum(b.void)} annullati` : ''}
                      </Text>
                    </Table.Td>
                    <Table.Td>{b.exported_at ? fmtDateTime(b.exported_at) : <Badge variant="light" color="yellow">Mai</Badge>}</Table.Td>
                    <Table.Td>
                      <Group gap={4} justify="flex-end" wrap="nowrap">
                        <Button component="a" href={`/api/contests/${id}/codes.xlsx?batch=${b.id}`} download size="xs" variant="light" leftSection={<IconFileSpreadsheet size={14} />}>
                          Excel
                        </Button>
                        <BatchMenu
                          batch={b}
                          onVoid={() => voidBatch.mutate({ path: `/contests/${id}/codes/batches/${b.id}/void` })}
                          onDelete={() => delBatch.mutate({ path: `/contests/${id}/codes/batches/${b.id}` })}
                        />
                      </Group>
                    </Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        )}
      </Section>
    </Stack>
  );
}

function BatchMenu({ batch, onVoid, onDelete }) {
  const [confirm, setConfirm] = useState(null);
  return (
    <>
      <Menu position="bottom-end">
        <Menu.Target>
          <ActionIcon variant="subtle" aria-label="Azioni">
            <IconDots size={16} />
          </ActionIcon>
        </Menu.Target>
        <Menu.Dropdown>
          <Menu.Item leftSection={<IconBan size={14} />} disabled={batch.available === 0} onClick={() => setConfirm('void')}>
            Annulla codici non usati
          </Menu.Item>
          <Menu.Item color="red" leftSection={<IconTrash size={14} />} disabled={!!batch.exported_at || batch.used > 0} onClick={() => setConfirm('delete')}>
            Elimina lotto
          </Menu.Item>
        </Menu.Dropdown>
      </Menu>
      <ConfirmModal
        opened={confirm === 'void'}
        onClose={() => setConfirm(null)}
        title={`Annullare il lotto "${batch.label}"?`}
        message={`${fmtNum(batch.available)} codici non ancora usati non saranno più validi per giocare. Usalo se i codici sono stati diffusi per errore.`}
        confirmLabel="Annulla codici"
        onConfirm={onVoid}
      />
      <ConfirmModal
        opened={confirm === 'delete'}
        onClose={() => setConfirm(null)}
        title={`Eliminare il lotto "${batch.label}"?`}
        message="Il lotto non è mai stato esportato: i codici verranno eliminati definitivamente."
        confirmLabel="Elimina"
        onConfirm={onDelete}
      />
    </>
  );
}

function Lookup({ contestId }) {
  const [code, setCode] = useState('');
  const [result, setResult] = useState(null);
  const search = async (e) => {
    e.preventDefault();
    try {
      setResult(await api(`/contests/${contestId}/codes/lookup?code=${encodeURIComponent(code)}`));
    } catch (err) {
      setResult({ error: err.message });
    }
  };
  const STATUS = { available: ['Disponibile', 'indigo'], used: ['Usato', 'teal'], void: ['Annullato', 'gray'] };
  return (
    <Section title="Verifica un codice" description="Per rispondere a un cliente: stato del codice ed esito della giocata.">
      <form onSubmit={search}>
        <Group align="flex-end">
          <TextInput label="Codice" value={code} onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, '').slice(0, 6))} placeholder="000000" className="mono" w={160} />
          <Button type="submit" variant="light" leftSection={<IconSearch size={16} />} disabled={code.length !== 6}>
            Cerca
          </Button>
        </Group>
      </form>
      {result && (
        <Stack gap={4} mt="sm">
          {result.error ? (
            <Text c="red" size="sm">
              {result.error}
            </Text>
          ) : (
            <>
              <Group gap="xs">
                <Text className="mono" fw={700}>
                  {result.code}
                </Text>
                <Badge color={STATUS[result.status][1]}>{STATUS[result.status][0]}</Badge>
                {result.result && <Badge color={RESULT[result.result].color} variant="light">{RESULT[result.result].label}</Badge>}
              </Group>
              <Text size="sm" c="dimmed">
                Lotto: {result.batch_label}
                {result.used_at ? ` · giocato il ${fmtDateTime(result.used_at)}` : ''}
              </Text>
            </>
          )}
        </Stack>
      )}
    </Section>
  );
}
