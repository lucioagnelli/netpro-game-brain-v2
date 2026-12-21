import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import {
  Stack,
  SimpleGrid,
  SegmentedControl,
  NumberInput,
  Select,
  Group,
  Button,
  Text,
  Alert,
  Table,
  Badge,
  TextInput,
  ActionIcon,
  Anchor,
  ColorSwatch,
  Switch,
} from '@mantine/core';
import { CompositeChart } from '@mantine/charts';
import { IconTruckDelivery, IconPackage, IconCalendarEvent, IconAlertTriangle, IconTrash, IconPlus, IconInfoCircle, IconBox } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, StatCard, ConfirmModal } from '../../components/ui.jsx';
import SlotStockSection from '../../components/SlotStockSection.jsx';
import { fmtNum, fmtDateTime, fmtDate, WEEKDAYS_SHORT } from '../../format.js';

const KINDS = { load: 'Carico iniziale', refill: 'Refill', adjust: 'Rettifica' };
const short = (t) => (t ? fmtDateTime(t).slice(0, 16) : '—');
const weekday = (date) => WEEKDAYS_SHORT[new Date(`${date}T00:00:00Z`).getUTCDay() || 7];

export default function Refill({ contest }) {
  const id = String(contest.id);
  const { data } = useApi(['contest', id, 'refill'], `/contests/${id}/refill`);
  if (!data) return null;
  const next = data.next_visit;
  const multi = data.prize_mode === 'multi';

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard
          label={multi ? 'Capienza piste dei premi' : 'Capienza macchina'}
          value={`${fmtNum(data.machine.capacity)} pz`}
          hint={`${data.machine.slots} piste attive`}
          icon={IconBox}
        />
        <StatCard
          label={data.tracked ? 'Scorta attuale' : 'Scorta stimata'}
          value={`${fmtNum(data.stock)} pz`}
          hint={
            data.auto_refill
              ? data.tracked
                ? 'refill secondo il piano (automatico)'
                : 'carico iniziale da fare prima dell’inizio'
              : data.tracked
                ? `${fmtNum(data.loaded)} caricati − ${fmtNum(data.dispensed_since_load)} erogati`
                : 'nessun carico registrato'
          }
          icon={IconPackage}
          color={data.stock <= data.threshold_pieces ? 'red' : 'teal'}
        />
        <StatCard
          label="Refill previsti"
          value={fmtNum(data.refill_count)}
          hint={multi ? `${fmtNum(data.refill_pieces)} pezzi in totale, per tutti i premi` : `${fmtNum(data.refill_pieces)} pezzi · minimo teorico ${data.min_refills ?? '—'}`}
          icon={IconTruckDelivery}
          color="orange"
        />
        <StatCard
          label="Prossimo refill"
          value={next ? short(next.trigger_at) : '—'}
          hint={next ? (next.deadline_at ? `entro ${short(next.deadline_at)}` : 'ultimo intervento') : 'nessun refill necessario'}
          icon={IconCalendarEvent}
          color={next?.urgent ? 'red' : 'indigo'}
        />
      </SimpleGrid>

      {data.warnings.length > 0 && (
        <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
          {data.warnings.map((w) => (
            <div key={w}>{w}</div>
          ))}
        </Alert>
      )}

      <SlotStockSection contestId={id} />

      {multi && <PrizeGroups groups={data.groups} />}

      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Settings contest={contest} data={data} />
        <StockForm contestId={id} data={data} />
      </SimpleGrid>

      <Section
        title="Andamento della scorta"
        description={
          data.basis === 'plan'
            ? 'Calcolato sui momenti vincenti del piano: ogni momento è un premio erogato.'
            : "Stima: il piano non è ancora generato, i premi di ogni giorno sono distribuiti uniformemente nell'orario di apertura."
        }
      >
        <CompositeChart
          h={280}
          data={data.timeline.map((d) => ({
            giorno: `${weekday(d.date)} ${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`,
            erogati: d.dispensed,
            refill: d.refilled,
            scorta: d.stock_end,
          }))}
          dataKey="giorno"
          withLegend
          referenceLines={data.threshold_pieces > 0 ? [{ y: data.threshold_pieces, label: 'Soglia', color: 'red.6' }] : []}
          series={[
            { name: 'scorta', label: 'Scorta a fine giornata', color: 'teal.6', type: 'area' },
            { name: 'erogati', label: 'Premi erogati', color: 'indigo.4', type: 'bar' },
            { name: 'refill', label: 'Pezzi caricati', color: 'orange.5', type: 'bar' },
          ]}
        />
      </Section>

      <Section
        title="Calendario dei refill"
        description="Quando la scorta scende alla soglia conviene intervenire; la colonna “Entro” indica l'erogazione che troverebbe la macchina vuota."
      >
        <Table.ScrollContainer minWidth={760}>
          <Table striped verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>#</Table.Th>
                <Table.Th>Intervento</Table.Th>
                {multi && <Table.Th>Premio</Table.Th>}
                <Table.Th>Quando</Table.Th>
                <Table.Th>Entro</Table.Th>
                <Table.Th ta="right">Scorta</Table.Th>
                <Table.Th ta="right">Da caricare</Table.Th>
                <Table.Th ta="right">Dopo</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {(multi ? data.groups.filter((g) => g.initial_load).map((g) => ({ ...g.initial_load, prize: g.prize })) : data.initial_load ? [data.initial_load] : []).map((l) => (
                <Table.Tr key={`init-${l.prize?.id ?? 0}`}>
                  <Table.Td c="dimmed">0</Table.Td>
                  <Table.Td>
                    <Badge color="indigo" variant="light">
                      Carico iniziale
                    </Badge>
                  </Table.Td>
                  {multi && <Table.Td>{l.prize.name}</Table.Td>}
                  <Table.Td>Prima dell'apertura</Table.Td>
                  <Table.Td>{fmtDate(l.before)}</Table.Td>
                  <Table.Td ta="right">0</Table.Td>
                  <Table.Td ta="right" fw={700}>
                    {fmtNum(l.quantity)}
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(l.quantity)}</Table.Td>
                </Table.Tr>
              ))}
              {data.visits.map((v) => (
                <Table.Tr key={v.n}>
                  <Table.Td c="dimmed">{v.n}</Table.Td>
                  <Table.Td>
                    <Badge color={v.urgent ? 'red' : 'orange'} variant="light">
                      {v.urgent ? 'Refill urgente' : 'Refill'}
                    </Badge>
                  </Table.Td>
                  {multi && <Table.Td>{v.prize}</Table.Td>}
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{short(v.trigger_at)}</Table.Td>
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>{v.deadline_at ? short(v.deadline_at) : '—'}</Table.Td>
                  <Table.Td ta="right">{fmtNum(v.stock_before)}</Table.Td>
                  <Table.Td ta="right" fw={700}>
                    {fmtNum(v.quantity)}
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(v.stock_after)}</Table.Td>
                </Table.Tr>
              ))}
              {!data.initial_load && data.visits.length === 0 && (
                <Table.Tr>
                  <Table.Td colSpan={multi ? 8 : 7}>
                    <Text c="dimmed" ta="center" py="sm">
                      La scorta attuale basta fino alla fine del concorso.
                    </Text>
                  </Table.Td>
                </Table.Tr>
              )}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
        <Text size="xs" c="dimmed" mt="xs">
          Ipotesi: a ogni refill la macchina viene riempita fino alla capienza, senza superare i premi ancora da erogare
          {data.threshold_pieces > 0 && contest.refill_unit === 'slot' ? '; con la soglia per pista si assume che le piste si svuotino in modo uniforme' : ''}.
        </Text>
      </Section>

      <History contestId={id} loads={data.loads} auto={data.auto_refill} />
    </Stack>
  );
}

/** Premi diversi per pista: scorta e refill di ogni premio sulle sue piste. */
function PrizeGroups({ groups }) {
  return (
    <Section title="Scorta per premio" description="Ogni premio ha le sue piste: scorta e refill sono calcolati separatamente.">
      <Table.ScrollContainer minWidth={760}>
        <Table verticalSpacing={6} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Premio</Table.Th>
              <Table.Th ta="right">Capienza</Table.Th>
              <Table.Th ta="right">Scorta</Table.Th>
              <Table.Th ta="right">Da erogare</Table.Th>
              <Table.Th ta="right">Refill</Table.Th>
              <Table.Th>Prossimo refill</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {groups.map((g) => (
              <Table.Tr key={g.prize.id}>
                <Table.Td>
                  <Group gap="xs" wrap="nowrap">
                    <ColorSwatch color={`var(--mantine-color-${g.prize.color}-6)`} size={12} />
                    <Text fw={600} size="sm">
                      {g.prize.name}
                    </Text>
                    <Text size="xs" c="dimmed" className="mono">
                      {g.slots} piste
                    </Text>
                  </Group>
                </Table.Td>
                <Table.Td ta="right">{fmtNum(g.capacity)}</Table.Td>
                <Table.Td ta="right" c={g.stock <= g.threshold_pieces ? 'red' : undefined} fw={600}>
                  {fmtNum(g.stock)}
                  {!g.tracked && (
                    <Text span size="xs" c="dimmed">
                      {' '}
                      stim.
                    </Text>
                  )}
                </Table.Td>
                <Table.Td ta="right">{fmtNum(g.to_dispense)}</Table.Td>
                <Table.Td ta="right">
                  {fmtNum(g.refill_count)}{' '}
                  <Text span size="xs" c="dimmed">
                    ({fmtNum(g.refill_pieces)} pz)
                  </Text>
                </Table.Td>
                <Table.Td>
                  {g.next_visit ? (
                    <Text size="sm" c={g.next_visit.urgent ? 'red' : undefined}>
                      {short(g.next_visit.trigger_at)}
                      {g.next_visit.deadline_at ? ` · entro ${short(g.next_visit.deadline_at)}` : ''}
                    </Text>
                  ) : (
                    <Text size="sm" c="dimmed">
                      nessuno
                    </Text>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Section>
  );
}

function Settings({ contest, data }) {
  const id = String(contest.id);
  const [v, setV] = useState(data.settings);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (!dirty) setV(data.settings);
  }, [data.settings, dirty]);
  const save = useAction({
    method: 'PUT',
    path: `/contests/${id}/refill`,
    invalidate: [['contest', id], ['dashboard']],
    success: 'Regola di refill salvata',
    onSuccess: () => setDirty(false),
  });
  const change = (patch) => {
    setDirty(true);
    setV((x) => ({ ...x, ...patch }));
  };
  const multi = data.prize_mode === 'multi';
  const pieces = v.refill_mode === 'threshold' ? (v.refill_unit === 'slot' ? (Number(v.refill_threshold) || 0) * data.machine.slots : Number(v.refill_threshold) || 0) : 0;

  return (
    <Section title="Quando fare il refill" description="Regola usata per calcolare il calendario degli interventi.">
      <Stack>
        <SegmentedControl
          value={v.refill_mode}
          onChange={(x) => change({ refill_mode: x, refill_threshold: x === 'threshold' && !v.refill_threshold ? 2 : v.refill_threshold })}
          data={[
            { value: 'empty', label: 'A macchina vuota' },
            { value: 'threshold', label: 'Sotto una soglia' },
          ]}
        />
        {v.refill_mode === 'threshold' ? (
          <Group align="flex-end" grow>
            <NumberInput label="Premi rimasti" value={v.refill_threshold} onChange={(x) => change({ refill_threshold: x })} min={1} allowDecimal={false} />
            <Select
              label="Riferiti a"
              value={v.refill_unit}
              onChange={(x) => change({ refill_unit: x })}
              allowDeselect={false}
              data={[
                { value: 'machine', label: multi ? 'Le piste di ogni premio' : 'Tutta la macchina' },
                { value: 'slot', label: 'Ogni pista' },
              ]}
            />
          </Group>
        ) : (
          <Text size="sm" c="dimmed">
            {multi
              ? "Il refill di un premio viene previsto quando le sue piste erogano l'ultimo pezzo, prima della vincita successiva di quel premio."
              : "Il refill viene previsto quando la macchina eroga l'ultimo pezzo, prima della vincita successiva."}
          </Text>
        )}
        {v.refill_mode === 'threshold' && !multi && (
          <Text size="sm" c="dimmed">
            Refill quando nella macchina restano {fmtNum(pieces)} pezzi o meno
            {v.refill_unit === 'slot' ? ` (${v.refill_threshold || 0} × ${data.machine.slots} piste)` : ''}.
          </Text>
        )}
        {v.refill_mode === 'threshold' && multi && (
          <Text size="sm" c="dimmed">
            Refill di un premio quando sulle sue piste restano{' '}
            {v.refill_unit === 'slot' ? `${v.refill_threshold || 0} pezzi per pista` : `${v.refill_threshold || 0} pezzi in totale`} o meno.
          </Text>
        )}
        <Switch
          checked={!!v.auto_refill}
          onChange={(e) => change({ auto_refill: e.currentTarget.checked })}
          label="Refill secondo il piano, senza registrare i carichi"
          description="Per tutta la durata del concorso si considerano fatti il carico iniziale e i refill previsti dal calendario: l'operatore segue il calendario e non registra nulla. Scorte delle piste e previsione si basano su questa ipotesi."
        />
        <Group justify="flex-end">
          {dirty && (
            <Button variant="default" onClick={() => setDirty(false)}>
              Annulla
            </Button>
          )}
          <Button onClick={() => save.mutate({ body: v })} loading={save.isPending} disabled={!dirty}>
            Salva e ricalcola
          </Button>
        </Group>
        {data.machine.capacity === 0 && (
          <Alert color="red" icon={<IconInfoCircle size={16} />}>
            Configura le piste e la loro capienza nella pagina{' '}
            <Anchor component={Link} to="/macchina">
              Macchina
            </Anchor>
            .
          </Alert>
        )}
      </Stack>
    </Section>
  );
}

function StockForm({ contestId, data }) {
  const multi = data.prize_mode === 'multi';
  const [prizeId, setPrizeId] = useState(multi && data.groups[0] ? String(data.groups[0].prize.id) : null);
  // Con premi diversi per pista scorta, capienza e quantità proposta sono quelle del premio scelto.
  const g = multi ? (data.groups.find((x) => String(x.prize.id) === prizeId) ?? data.groups[0]) : { ...data, capacity: data.machine.capacity };
  const [kind, setKind] = useState(g?.tracked ? 'refill' : 'load');
  // Primo carico registrato a concorso avviato: si inseriscono i pezzi presenti adesso (proposta = scorta stimata).
  const proposal = (x) => (x ? (x.tracked ? x.suggested_load : x.initial_load ? x.initial_load.quantity : x.stock) : 0);
  const [quantity, setQuantity] = useState(proposal(g));
  const [note, setNote] = useState('');
  useEffect(() => {
    setKind(g?.tracked ? 'refill' : 'load');
    setQuantity(proposal(g));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g?.tracked, g?.suggested_load, g?.stock, prizeId]);
  const add = useAction({
    path: `/contests/${contestId}/stock`,
    invalidate: [['contest', contestId], ['dashboard']],
    success: 'Carico registrato',
    onSuccess: () => setNote(''),
  });
  if (!g) return null;
  if (data.auto_refill) {
    return (
      <Section title="Carichi" description="Refill secondo il piano: non serve registrare i carichi.">
        <Alert color="blue" icon={<IconInfoCircle size={16} />}>
          {data.initial_load
            ? `Prima dell'inizio carica ${fmtNum(data.initial_load.quantity)} pezzi; poi segui il calendario dei refill qui sotto.`
            : "L'operatore segue il calendario dei refill qui sotto: carico iniziale e refill vengono considerati fatti nel momento previsto. Se la macchina non è stata riempita come previsto, disattiva il refill secondo il piano e registra il conteggio reale dei pezzi."}
        </Alert>
      </Section>
    );
  }
  const after = (g.tracked ? g.stock : 0) + (Number(quantity) || 0);

  return (
    <Section title="Registra carico" description="Registra ogni carico fatto sulla macchina: la previsione parte dalla scorta reale.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          add.mutate({ body: { kind, quantity, note, prize_id: multi ? Number(prizeId) : undefined } });
        }}
      >
        <Stack>
          {multi && (
            <Select
              label="Premio caricato"
              value={prizeId}
              onChange={(x) => x && setPrizeId(x)}
              allowDeselect={false}
              data={data.groups.map((x) => ({ value: String(x.prize.id), label: `${x.prize.name} (piste ${x.prize.slot_codes.join(' ')})` }))}
            />
          )}
          <SegmentedControl
            value={kind}
            onChange={setKind}
            data={[
              { value: 'load', label: 'Carico iniziale' },
              { value: 'refill', label: 'Refill' },
              { value: 'adjust', label: 'Rettifica' },
            ]}
          />
          <Group align="flex-end" grow>
            <NumberInput
              label="Pezzi"
              description={
                kind === 'adjust'
                  ? 'Negativo per togliere pezzi'
                  : g.tracked
                    ? `Proposti: ${fmtNum(g.suggested_load)} per riempire`
                    : g.initial_load
                      ? `Proposti: ${fmtNum(g.initial_load.quantity)} per il carico iniziale`
                      : `Pezzi presenti adesso (stima: ${fmtNum(g.stock)})`
              }
              value={quantity}
              onChange={setQuantity}
              allowDecimal={false}
              min={kind === 'adjust' ? undefined : 1}
            />
            <TextInput label="Nota" placeholder="es. refill del mattino" value={note} onChange={(e) => setNote(e.currentTarget.value)} />
          </Group>
          <Group justify="space-between">
            <Text size="sm" c={after > g.capacity ? 'red' : 'dimmed'}>
              Scorta dopo il carico: {fmtNum(after)} / {fmtNum(g.capacity)}
            </Text>
            <Button type="submit" leftSection={<IconPlus size={16} />} loading={add.isPending} disabled={!Number(quantity)}>
              Registra
            </Button>
          </Group>
        </Stack>
      </form>
    </Section>
  );
}

function History({ contestId, loads, auto }) {
  const [del, setDel] = useState(null);
  const remove = useAction({ method: 'DELETE', invalidate: [['contest', contestId], ['dashboard']], success: 'Registrazione eliminata' });
  return (
    <Section
      title={auto ? 'Carichi considerati (automatici)' : 'Storico carichi'}
      description={auto ? 'Carico iniziale e refill già avvenuti secondo il piano. I refill futuri sono nel calendario.' : undefined}
    >
      {loads.length === 0 ? (
        <Text c="dimmed" size="sm">
          {auto ? 'Nessun carico: il concorso non è ancora iniziato.' : 'Nessun carico registrato.'}
        </Text>
      ) : (
        <Table verticalSpacing={4} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Data e ora</Table.Th>
              <Table.Th>Tipo</Table.Th>
              <Table.Th>Premio</Table.Th>
              <Table.Th ta="right">Pezzi</Table.Th>
              <Table.Th>Nota</Table.Th>
              <Table.Th>Operatore</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {loads.map((l) => (
              <Table.Tr key={l.id}>
                <Table.Td>{fmtDateTime(l.at)}</Table.Td>
                <Table.Td>{KINDS[l.kind]}</Table.Td>
                <Table.Td>{l.prize ?? '—'}</Table.Td>
                <Table.Td ta="right" fw={600}>
                  {l.quantity > 0 ? `+${l.quantity}` : l.quantity}
                </Table.Td>
                <Table.Td>{l.note}</Table.Td>
                <Table.Td c="dimmed">{l.actor}</Table.Td>
                <Table.Td>
                  {!l.auto && (
                    <ActionIcon variant="subtle" color="red" onClick={() => setDel(l)} aria-label="Elimina">
                      <IconTrash size={14} />
                    </ActionIcon>
                  )}
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      )}
      <ConfirmModal
        opened={!!del}
        onClose={() => setDel(null)}
        title="Eliminare questa registrazione?"
        message={del ? `${KINDS[del.kind]} del ${fmtDateTime(del.at)} (${del.quantity} pezzi). Usalo solo per correggere un errore di inserimento.` : ''}
        confirmLabel="Elimina"
        onConfirm={() => remove.mutate({ path: `/contests/${contestId}/stock/${del.id}` })}
      />
    </Section>
  );
}
