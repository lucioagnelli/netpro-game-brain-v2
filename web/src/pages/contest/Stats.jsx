import { Stack, SimpleGrid, Table, Text, Group, Button } from "@mantine/core";
import { BarChart, CompositeChart, DonutChart } from "@mantine/charts";
import {
  IconPlayerPlay,
  IconTrophy,
  IconBan,
  IconCalendar,
  IconFileSpreadsheet,
  IconPercentage,
} from "@tabler/icons-react";
import { useApi } from "../../api.js";
import { Section, StatCard } from "../../components/ui.jsx";
import {
  fmtNum,
  fmtPct,
  fmtDateTime,
  WEEKDAYS_SHORT,
  WEEKDAYS,
  REJECT_REASON,
} from "../../format.js";

export default function Stats({ contest }) {
  const id = String(contest.id);
  const { data } = useApi(["contest", id, "stats"], `/contests/${id}/stats`);
  if (!data) return null;
  const t = data.totals;
  const byDay = data.byDay.map((d) => ({
    giorno: `${WEEKDAYS_SHORT[d.weekday]} ${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`,
    giocate: d.plays,
    vincite: d.wins,
    premi: d.planned,
  }));
  const firstHour = data.byHour.findIndex((h) => h.plays > 0);
  const lastHour =
    23 - [...data.byHour].reverse().findIndex((h) => h.plays > 0);
  const hours = data.byHour
    .slice(
      Math.min(firstHour < 0 ? 8 : firstHour, 8),
      Math.max(lastHour, 21) + 1,
    )
    .map((h) => ({ ora: `${h.hour}`, giocate: h.plays, vincite: h.wins }));
  const codesDonut = [
    { name: "Usati", value: data.codes.used, color: "teal.6" },
    { name: "Disponibili", value: data.codes.available, color: "indigo.3" },
    { name: "Annullati", value: data.codes.void, color: "gray.4" },
  ].filter((x) => x.value > 0);

  return (
    <Stack>
      <Group justify="space-between">
        <Text c="dimmed" size="sm">
          {t.first_play
            ? `Prima giocata ${fmtDateTime(t.first_play)} · ultima ${fmtDateTime(t.last_play)}`
            : "Nessuna giocata registrata"}
        </Text>
        <Button
          component="a"
          href={`/api/contests/${id}/plays.xlsx`}
          download
          variant="light"
          size="xs"
          leftSection={<IconFileSpreadsheet size={14} />}
        >
          Esporta giocate
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 2, md: 3, xl: 6 }}>
        <StatCard
          label="Giocate"
          value={fmtNum(t.plays)}
          hint={`oggi ${fmtNum(t.today_plays)}`}
          icon={IconPlayerPlay}
        />
        <StatCard
          label="Vincite"
          value={fmtNum(t.wins)}
          hint={`su ${fmtNum(data.plan.moments)} premi`}
          icon={IconTrophy}
          color="teal"
        />
        <StatCard
          label="% vincita"
          value={fmtPct(t.win_rate)}
          icon={IconPercentage}
          color="grape"
        />
        <StatCard
          label="Media al giorno"
          value={fmtNum(t.avg_per_day)}
          hint="nei giorni con giocate"
          icon={IconCalendar}
          color="indigo"
        />
        <StatCard
          label="Rifiutate"
          value={fmtNum(t.rejected)}
          hint="codici non validi o già usati"
          icon={IconBan}
          color="red"
        />
        <StatCard
          label="Consegne"
          value={`${fmtNum(t.delivered)} / ${fmtNum(t.wins)}`}
          hint={
            t.pending + t.failed
              ? `${fmtNum(t.pending + t.failed)} da verificare`
              : "tutte confermate"
          }
          color="orange"
        />
      </SimpleGrid>

      <Section
        title="Andamento giornaliero"
        description="Giocate e vincite per giorno, confrontate con i premi previsti dal piano."
      >
        <CompositeChart
          h={300}
          data={byDay}
          dataKey="giorno"
          withLegend
          series={[
            {
              name: "giocate",
              label: "Giocate",
              color: "indigo.4",
              type: "bar",
            },
            { name: "vincite", label: "Vincite", color: "teal.6", type: "bar" },
            {
              name: "premi",
              label: "Premi previsti",
              color: "orange.6",
              type: "line",
            },
          ]}
        />
      </Section>

      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Section
          title="Fasce orarie"
          description="Quando si gioca di più (tutto il periodo)."
        >
          <BarChart
            h={260}
            data={hours}
            dataKey="ora"
            series={[
              { name: "giocate", label: "Giocate", color: "indigo.4" },
              { name: "vincite", label: "Vincite", color: "teal.6" },
            ]}
            withLegend
          />
        </Section>
        <Section
          title="Giorni della settimana"
          description="Media di giocate per giorno della settimana."
        >
          <BarChart
            h={260}
            data={data.byWeekday.map((w) => ({
              giorno: WEEKDAYS_SHORT[w.weekday],
              media: w.avg,
            }))}
            dataKey="giorno"
            series={[
              { name: "media", label: "Media giocate", color: "grape.5" },
            ]}
          />
        </Section>
      </SimpleGrid>

      <SimpleGrid cols={{ base: 1, lg: contest.use_codes ? 2 : 1 }}>
        {contest.use_codes && (
          <Section title="Codici">
            <Group justify="center">
              {codesDonut.length ? (
                <DonutChart
                  data={codesDonut}
                  withLabelsLine
                  withLabels
                  size={180}
                  thickness={28}
                  tooltipDataSource="segment"
                />
              ) : (
                <Text c="dimmed">Nessun codice generato.</Text>
              )}
            </Group>
          </Section>
        )}
        <Section title="Giocate rifiutate per motivo">
          <Table>
            <Table.Tbody>
              {data.rejectedBy.length === 0 && (
                <Table.Tr>
                  <Table.Td c="dimmed">Nessuna giocata rifiutata.</Table.Td>
                </Table.Tr>
              )}
              {data.rejectedBy.map((r) => (
                <Table.Tr key={r.reason}>
                  <Table.Td>{REJECT_REASON[r.reason] ?? r.reason}</Table.Td>
                  <Table.Td ta="right" fw={600}>
                    {fmtNum(r.n)}
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
          <Text size="xs" c="dimmed" mt="xs">
            Molti “codice inesistente” possono indicare tentativi di indovinare
            i codici.
          </Text>
        </Section>
      </SimpleGrid>

      <Section title="Dettaglio per giorno">
        <Table.ScrollContainer minWidth={600} mah={400}>
          <Table striped stickyHeader fz="sm" verticalSpacing={4}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Giorno</Table.Th>
                <Table.Th ta="right">Giocate</Table.Th>
                <Table.Th ta="right">Vincite</Table.Th>
                <Table.Th ta="right">Premi previsti</Table.Th>
                <Table.Th ta="right">Rifiutate</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.byDay.map((d) => (
                <Table.Tr key={d.date} c={d.closed ? "dimmed" : undefined}>
                  <Table.Td>
                    {WEEKDAYS[d.weekday]}{" "}
                    {d.date.split("-").reverse().join("/")}
                    {d.closed ? " (chiuso)" : ""}
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(d.plays)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(d.wins)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(d.planned)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(d.rejected)}</Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Section>
    </Stack>
  );
}
