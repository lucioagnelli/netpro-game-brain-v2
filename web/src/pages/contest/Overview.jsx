import { Link, useNavigate } from 'react-router';
import { SimpleGrid, Stack, Group, Text, ThemeIcon, Table, Badge, Button } from '@mantine/core';
import { IconCheck, IconX, IconTrash } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, ConfirmButton } from '../../components/ui.jsx';
import ContestForm from '../../components/ContestForm.jsx';
import { fmtDateTime, fmtNum } from '../../format.js';

export default function Overview({ contest }) {
  const navigate = useNavigate();
  const id = String(contest.id);
  const events = useApi(['contest', id, 'events'], `/contests/${id}/events`);
  const codes = useApi(['contest', id, 'codes'], `/contests/${id}/codes`);
  const prizes = useApi(['contest', id, 'prizes'], `/contests/${id}/prizes`);
  const save = useAction({ method: 'PUT', path: `/contests/${id}`, invalidate: [['contest', id], ['contests']], success: 'Dati del concorso salvati' });
  const del = useAction({
    method: 'DELETE',
    path: `/contests/${id}`,
    invalidate: [['contests'], ['dashboard']],
    success: 'Concorso eliminato',
    onSuccess: () => navigate('/concorsi'),
  });

  const steps = [
    { done: true, label: 'Dati del concorso', hint: `${fmtNum(contest.total_prizes)} premi` },
    { done: true, label: 'Orari di apertura', hint: 'Verifica orari ed eccezioni', to: 'orari' },
    {
      done: contest.prize_mode === 'single' || (prizes.data && prizes.data.problems.length === 0),
      label: 'Premi e piste',
      hint: contest.prize_mode === 'single' ? 'Premio unico su tutte le piste attive' : prizes.data?.problems.length ? prizes.data.problems[0] : `${fmtNum(prizes.data?.prizes.length ?? 0)} tipi di premio`,
      to: 'premi',
    },
    { done: !!contest.plan_generated_at, label: 'Piano vincite', hint: contest.plan_generated_at ? `Generato il ${fmtDateTime(contest.plan_generated_at)}` : 'Da generare', to: 'piano' },
    { done: (codes.data?.summary.total ?? 0) > 0, label: 'Codici di gioco', hint: `${fmtNum(codes.data?.summary.total ?? 0)} codici generati`, to: 'codici' },
  ];

  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }}>
      <Stack>
        <Section title="Dati del concorso">
          <ContestForm key={contest.updated_at} initial={contest} locked={!!contest.plan_generated_at} loading={save.isPending} onSubmit={(body) => save.mutate({ body })} />
        </Section>
        <Section
          title="Elimina concorso"
          description="Possibile solo se non ci sono giocate registrate. Elimina anche piano e codici."
          right={
            <ConfirmButton
              variant="light"
              leftSection={<IconTrash size={16} />}
              title="Eliminare il concorso?"
              message={`Il concorso ${contest.code} verrà eliminato con piano vincite e codici. L'operazione non è reversibile.`}
              confirmLabel="Elimina"
              onConfirm={() => del.mutate()}
              loading={del.isPending}
              disabled={contest.plays > 0}
            >
              Elimina
            </ConfirmButton>
          }
        />
      </Stack>
      <Stack>
        <Section title="Preparazione">
          <Stack gap="xs">
            {steps.map((s) => (
              <Group key={s.label} justify="space-between" wrap="nowrap">
                <Group gap="sm" wrap="nowrap">
                  <ThemeIcon color={s.done ? 'teal' : 'gray'} variant="light" radius="xl">
                    {s.done ? <IconCheck size={16} /> : <IconX size={16} />}
                  </ThemeIcon>
                  <div>
                    <Text fw={600}>{s.label}</Text>
                    <Text size="xs" c="dimmed">
                      {s.hint}
                    </Text>
                  </div>
                </Group>
                {s.to && (
                  <Button component={Link} to={s.to} size="xs" variant="subtle">
                    Apri
                  </Button>
                )}
              </Group>
            ))}
          </Stack>
        </Section>
        <Section title="Registro operazioni" description="Chi ha fatto cosa e quando">
          <Table.ScrollContainer minWidth={400} mah={420}>
            <Table fz="sm" verticalSpacing={4}>
              <Table.Tbody>
                {(events.data ?? []).map((e) => (
                  <Table.Tr key={e.id}>
                    <Table.Td style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(e.at)}</Table.Td>
                    <Table.Td>
                      {e.level !== 'info' && (
                        <Badge size="xs" color={e.level === 'warn' ? 'orange' : 'red'} mr={4}>
                          {e.level}
                        </Badge>
                      )}
                      {e.message}
                    </Table.Td>
                    <Table.Td c="dimmed">{e.actor}</Table.Td>
                  </Table.Tr>
                ))}
              </Table.Tbody>
            </Table>
          </Table.ScrollContainer>
        </Section>
      </Stack>
    </SimpleGrid>
  );
}

