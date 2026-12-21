import { Link } from "react-router";
import {
  Title,
  Text,
  SimpleGrid,
  Grid,
  Group,
  Button,
  Paper,
  Table,
  Stack,
  Badge,
  Alert,
} from "@mantine/core";
import { BarChart } from "@mantine/charts";
import {
  IconPlayerPlay,
  IconTrophy,
  IconTicket,
  IconGift,
  IconAlertTriangle,
  IconPlus,
  IconTruckDelivery,
} from "@tabler/icons-react";
import { useApi } from "../api.js";
import { StatCard, StatusBadge, MapBadge, Section } from "../components/ui.jsx";
import MachineFront from "../components/MachineFront.jsx";
import {
  fmtDate,
  fmtNum,
  fmtDateTime,
  fmtTime,
  RESULT,
  DELIVERY,
  REJECT_REASON,
} from "../format.js";

export default function Dashboard() {
  const { data } = useApi(["dashboard"], "/dashboard", {
    refetchInterval: 60_000,
  });
  if (!data) return null;
  const { contest, stats, recent, today, active, refill } = data;

  if (!contest) {
    return (
      <Stack>
        <Title order={2}>Dashboard</Title>
        <Paper withBorder p="xl" ta="center">
          <Text mb="md">Nessun concorso in corso o programmato.</Text>
          <Button
            component={Link}
            to="/concorsi?nuovo=1"
            leftSection={<IconPlus size={16} />}
          >
            Crea un concorso
          </Button>
        </Paper>
      </Stack>
    );
  }

  const t = stats.totals;
  const p = stats.plan;
  const issues = [];
  if (!contest.plan_generated_at)
    issues.push("Il piano vincite non è ancora stato generato.");
  if (contest.use_codes && stats.codes.total === 0)
    issues.push("Non sono ancora stati generati i codici di gioco.");
  const nv = refill?.next_visit;
  if (nv?.urgent)
    issues.push(
      `Refill urgente: la macchina è vuota (${fmtNum(nv.quantity)} pezzi da caricare).`,
    );
  else if (nv && nv.trigger_at.slice(0, 10) <= data.now.slice(0, 10))
    issues.push(
      `Refill previsto oggi alle ${nv.trigger_at.slice(11, 16)} (${fmtNum(nv.quantity)} pezzi)${nv.deadline_at ? `, entro ${fmtDateTime(nv.deadline_at).slice(0, 16)}` : ""}.`,
    );
  if (t.pending + t.failed > 0)
    issues.push(
      `${t.pending + t.failed} premi vinti non risultano consegnati.`,
    );

  return (
    <Stack>
      <Group justify="space-between">
        <div>
          <Text size="sm" c="dimmed">
            {active ? "Concorso in corso" : "Prossimo concorso"}
          </Text>
          <Group gap="sm">
            <Title order={2}>{contest.name}</Title>
            <StatusBadge status={contest.status} />
          </Group>
          <Text c="dimmed">
            {contest.venue}
            {contest.city ? `, ${contest.city}` : ""} ·{" "}
            {fmtDate(contest.start_date)} → {fmtDate(contest.end_date)} ·{" "}
            {contest.code}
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

      <SimpleGrid cols={{ base: 2, md: 5 }}>
        <StatCard
          label="Giocate oggi"
          value={fmtNum(t.today_plays)}
          hint={`${fmtNum(t.plays)} in totale`}
          icon={IconPlayerPlay}
        />
        <StatCard
          label="Vincite oggi"
          value={fmtNum(t.today_wins)}
          hint={`${fmtNum(t.wins)} in totale`}
          icon={IconTrophy}
          color="teal"
        />
        <StatCard
          label="Premi residui"
          value={fmtNum(p.remaining)}
          hint={`${fmtNum(p.due)} in attesa di giocata`}
          icon={IconGift}
          color="orange"
        />
        {contest.use_codes ? (
          <StatCard
            label="Codici disponibili"
            value={fmtNum(stats.codes.available)}
            hint={`${fmtNum(stats.codes.used)} usati su ${fmtNum(stats.codes.total)}`}
            icon={IconTicket}
            color="grape"
          />
        ) : (
          <StatCard
            label="Avvio della giocata"
            value="Tocco"
            hint="senza codice"
            icon={IconTicket}
            color="grape"
          />
        )}
        <StatCard
          label="Scorta macchina"
          value={
            refill
              ? `${fmtNum(refill.stock)} / ${fmtNum(refill.capacity)}`
              : "—"
          }
          hint={
            nv
              ? `prossimo refill ${fmtDateTime(nv.trigger_at).slice(0, 16)}`
              : "nessun refill previsto"
          }
          icon={IconTruckDelivery}
          color={nv?.urgent ? "red" : "teal"}
        />
      </SimpleGrid>

      <Grid>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Section
            title="Macchina"
            description="Premi rimasti / posti in ogni pista e pagina attuale del touchscreen."
          >
            <MachineFront />
          </Section>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack>
            <Section title="Giocate di oggi per ora">
              <BarChart
                h={260}
                data={today
                  .filter((h) => h.hour >= 7 && h.hour <= 23)
                  .map((h) => ({
                    ...h,
                    ora: `${h.hour}:00`,
                    perse: h.plays - h.wins,
                  }))}
                dataKey="ora"
                type="stacked"
                series={[
                  { name: "wins", label: "Vinte", color: "teal.6" },
                  { name: "perse", label: "Non vinte", color: "indigo.3" },
                ]}
                withLegend
              />
            </Section>
            <Section
              title="Ultime giocate"
              description="Si aggiorna in tempo reale"
            >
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
                      <Table.Td style={{ whiteSpace: "nowrap" }}>
                        {r.played_at.startsWith(data.now.slice(0, 10))
                          ? fmtTime(r.played_at)
                          : fmtDateTime(r.played_at)}
                      </Table.Td>
                      <Table.Td className="mono">{r.code}</Table.Td>
                      <Table.Td>
                        <MapBadge map={RESULT} value={r.result} />
                        {r.reason && (
                          <Badge variant="transparent" color="red" size="sm">
                            {REJECT_REASON[r.reason] ?? r.reason}
                          </Badge>
                        )}
                      </Table.Td>
                      <Table.Td style={{ whiteSpace: "nowrap" }}>
                        {r.delivery ? (
                          <MapBadge map={DELIVERY} value={r.delivery} />
                        ) : (
                          ""
                        )}
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Section>
          </Stack>
        </Grid.Col>
      </Grid>
    </Stack>
  );
}
