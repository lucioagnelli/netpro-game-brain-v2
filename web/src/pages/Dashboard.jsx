import { Link } from 'react-router';
import { Title, Text, SimpleGrid, Group, Button, Paper, Table, Stack, Badge, Alert } from '@mantine/core';
import { BarChart } from '@mantine/charts';
import { IconPlayerPlay, IconTrophy, IconTicket, IconGift, IconAlertTriangle, IconPlus } from '@tabler/icons-react';
import { useApi } from '../api.js';
import { StatCard, StatusBadge, MapBadge, Section } from '../components/ui.jsx';
import { fmtDate, fmtNum, fmtDateTime, fmtTime, RESULT, DELIVERY, REJECT_REASON } from '../format.js';

export default function Dashboard() {
  const { data } = useApi(['dashboard'], '/dashboard', { refetchInterval: 60_000 });
  if (!data) return null;
  const { contest, stats, recent, today, active } = data;

  if (!contest) {
    return (
      <Stack>
        <Title order={2}>Dashboard</Title>
        <Paper withBorder p="xl" ta="center">
          <Text mb="md">Nessun concorso in corso o programmato.</Text>
          <Button component={Link} to="/concorsi?nuovo=1" leftSection={<IconPlus size={16} />}>
            Crea un concorso
          </Button>
        </Paper>
      </Stack>
    );
  }

  const t = stats.totals;
  const p = stats.plan;
  const issues = [];
  if (!contest.plan_generated_at) issues.push('Il piano vincite non è ancora stato generato.');
  if (stats.codes.total === 0) issues.push('Non sono ancora stati generati i codici di gioco.');
  if (t.pending + t.failed > 0) issues.push(`${t.pending + t.failed} premi vinti non risultano consegnati.`);

  return (
    <Stack>
      <Group justify="space-between">
        <div>
          <Text size="sm" c="dimmed">
            {active ? 'Concorso in corso' : 'Prossimo concorso'}
          </Text>
          <Group gap="sm">
            <Title order={2}>{contest.name}</Title>
            <StatusBadge status={contest.status} />
          </Group>
          <Text c="dimmed">
            {contest.venue}
            {contest.city ? `, ${contest.city}` : ''} · {fmtDate(contest.start_date)} → {fmtDate(contest.end_date)} · {contest.code}
          </Text>
        </div>
        <Button component={Link} to={`/concorsi/${contest.id}`} variant="light">
          Apri concorso
        </Button>
      </Group>

      {issues.length > 0 && (
        <Alert color="yellow" icon={<IconAlertTriangle size={18} />}>
          {issues.map((i) => (
            <div key={i}>{i}</div>
          ))}
        </Alert>
      )}

      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Giocate oggi" value={fmtNum(t.today_plays)} hint={`${fmtNum(t.plays)} in totale`} icon={IconPlayerPlay} />
        <StatCard label="Vincite oggi" value={fmtNum(t.today_wins)} hint={`${fmtNum(t.wins)} in totale`} icon={IconTrophy} color="teal" />
        <StatCard label="Premi residui" value={fmtNum(p.remaining)} hint={`${fmtNum(p.due)} in attesa di giocata`} icon={IconGift} color="orange" />
        <StatCard label="Codici disponibili" value={fmtNum(stats.codes.available)} hint={`${fmtNum(stats.codes.used)} usati su ${fmtNum(stats.codes.total)}`} icon={IconTicket} color="grape" />
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Section title="Giocate di oggi per ora">
          <BarChart
            h={260}
            data={today.filter((h) => h.hour >= 7 && h.hour <= 23).map((h) => ({ ...h, ora: `${h.hour}:00`, perse: h.plays - h.wins }))}
            dataKey="ora"
            type="stacked"
            series={[
              { name: 'wins', label: 'Vinte', color: 'teal.6' },
              { name: 'perse', label: 'Non vinte', color: 'indigo.3' },
            ]}
            withLegend
          />
        </Section>
        <Section title="Ultime giocate" description="Si aggiorna in tempo reale">
          <Table striped highlightOnHover verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Ora</Table.Th>
                <Table.Th>Codice</Table.Th>
                <Table.Th>Esito</Table.Th>
                <Table.Th>Consegna</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {recent.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={4}>
                    <Text c="dimmed" size="sm">
                      Nessuna giocata.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
              {recent.map((r) => (
                <Table.Tr key={r.id} className="flash-row">
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{r.played_at.startsWith(data.now.slice(0, 10)) ? fmtTime(r.played_at) : fmtDateTime(r.played_at)}</Table.Td>
                  <Table.Td className="mono">{r.code}</Table.Td>
                  <Table.Td>
                    <MapBadge map={RESULT} value={r.result} />
                    {r.reason && (
                      <Badge variant="transparent" color="red" size="sm">
                        {REJECT_REASON[r.reason] ?? r.reason}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{r.delivery ? <MapBadge map={DELIVERY} value={r.delivery} /> : ''}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Section>
      </SimpleGrid>
    </Stack>
  );
}
