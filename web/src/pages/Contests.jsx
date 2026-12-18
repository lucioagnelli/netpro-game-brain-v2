import { useNavigate, useSearchParams } from 'react-router';
import { Title, Group, Button, Paper, Table, Text, Modal, Stack } from '@mantine/core';
import { IconPlus } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { StatusBadge } from '../components/ui.jsx';
import ContestForm from '../components/ContestForm.jsx';
import { fmtDate, fmtNum } from '../format.js';

export default function Contests() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const creating = params.get('nuovo') === '1';
  const { data = [] } = useApi(['contests'], '/contests');
  const create = useAction({
    path: '/contests',
    invalidate: [['contests'], ['dashboard']],
    success: (c) => `Concorso ${c.code} creato`,
    onSuccess: (c) => navigate(`/concorsi/${c.id}`),
  });

  return (
    <Stack>
      <Group justify="space-between">
        <Title order={2}>Concorsi</Title>
        <Button leftSection={<IconPlus size={16} />} onClick={() => setParams({ nuovo: '1' })}>
          Nuovo concorso
        </Button>
      </Group>
      <Paper withBorder radius="md">
        <Table.ScrollContainer minWidth={800}>
          <Table highlightOnHover verticalSpacing="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Concorso</Table.Th>
                <Table.Th>Luogo</Table.Th>
                <Table.Th>Periodo</Table.Th>
                <Table.Th ta="right">Premi</Table.Th>
                <Table.Th ta="right">Giocate</Table.Th>
                <Table.Th ta="right">Vincite</Table.Th>
                <Table.Th>Stato</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={7}>
                    <Text c="dimmed" ta="center" py="lg">
                      Nessun concorso. Crea il primo con “Nuovo concorso”.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {data.map((c) => (
                <Table.Tr key={c.id} style={{ cursor: 'pointer' }} onClick={() => navigate(`/concorsi/${c.id}`)}>
                  <Table.Td>
                    <Text fw={600}>{c.name}</Text>
                    <Text size="xs" c="dimmed" className="mono">
                      {c.code}
                    </Text>
                  </Table.Td>
                  <Table.Td>
                    {c.venue}
                    {c.city && (
                      <Text size="xs" c="dimmed">
                        {c.city}
                      </Text>
                    )}
                  </Table.Td>
                  <Table.Td>
                    {fmtDate(c.start_date)} → {fmtDate(c.end_date)}
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(c.total_prizes)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(c.plays)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(c.wins)}</Table.Td>
                  <Table.Td>
                    <StatusBadge status={c.status} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Paper>
      <Modal opened={creating} onClose={() => setParams({})} title="Nuovo concorso" size="lg">
        <ContestForm onSubmit={(body) => create.mutate({ body })} loading={create.isPending} submitLabel="Crea concorso" />
      </Modal>
    </Stack>
  );
}
