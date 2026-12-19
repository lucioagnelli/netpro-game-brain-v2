import { useEffect, useMemo, useState } from 'react';
import { Stack, SimpleGrid, SegmentedControl, Text, Group, Button, Alert, Table, NumberInput, Badge, Radio, ColorSwatch } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { BarChart } from '@mantine/charts';
import { IconDice5, IconAlertTriangle, IconFileSpreadsheet, IconRotate, IconCalendarRepeat, IconLock, IconGift, IconClockHour4, IconHourglass } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, StatCard, ConfirmButton, MapBadge, Pager } from '../../components/ui.jsx';
import { DangerModal } from '../../components/DangerZone.jsx';
import { fmtDay, fmtNum, fmtDuration, fmtDateTime, MOMENT, WEEKDAYS_SHORT, DELIVERY } from '../../format.js';

const DAY_MODES = [
  { value: 'hours', label: 'Proporzionale alle ore', hint: 'Più premi nei giorni con apertura più lunga.' },
  { value: 'equal', label: 'Uguale ogni giorno', hint: 'Stesso numero di premi per ogni giorno di apertura.' },
  { value: 'manual', label: 'Manuale', hint: 'Decidi tu quanti premi assegnare a ogni giorno (es. più premi nel weekend).' },
];
const INTRADAY = [
  { value: 'stratified', label: 'Regolare', hint: 'La giornata è divisa in fasce uguali, un momento a caso in ogni fascia: premi distribuiti lungo tutto l\'orario ma imprevedibili.' },
  { value: 'uniform', label: 'Casuale puro', hint: 'Momenti estratti a caso su tutta la giornata: possono concentrarsi in alcune ore.' },
];
const ROLLOVER = [
  { value: 'carry', label: 'Restano in palio', hint: 'Un momento vincente non giocato viene vinto dalla prima giocata successiva, anche nei giorni seguenti.' },
  { value: 'same_day', label: 'Scadono a fine giornata', hint: 'I momenti non vinti entro la chiusura decadono (premi non assegnati).' },
];

export default function Plan({ contest }) {
  const id = String(contest.id);
  const { data: plan } = useApi(['contest', id, 'plan'], `/contests/${id}/plan`);
  const [settings, setSettings] = useState(null);
  const [manual, setManual] = useState({});
  const [dirty, setDirty] = useState(false);
  const [danger, setDanger] = useState(null);

  useEffect(() => {
    if (plan && !dirty) {
      setSettings(plan.settings);
      setManual(Object.fromEntries(plan.days.map((d) => [d.date, d.prizes])));
    }
  }, [plan, dirty]);

  const inv = [['contest', id], ['contests'], ['dashboard']];
  const save = useAction({ method: 'PUT', path: `/contests/${id}/plan`, invalidate: inv, success: 'Impostazioni salvate', onSuccess: () => setDirty(false) });
  const generate = useAction({ path: `/contests/${id}/plan/generate`, invalidate: inv, success: (p) => `Piano generato: ${fmtNum(p.summary.moments)} momenti vincenti` });
  const reset = useAction({ path: `/contests/${id}/plan/reset`, invalidate: inv, success: 'Piano annullato' });

  const manualSum = useMemo(() => Object.values(manual).reduce((a, n) => a + (Number(n) || 0), 0), [manual]);
  if (!plan || !settings) return null;

  const generated = plan.generated;
  const s = plan.summary;
  const isManual = settings.day_mode === 'manual';
  const change = (patch) => {
    setDirty(true);
    setSettings((x) => ({ ...x, ...patch }));
  };
  const saveBody = () => ({ ...settings, days: isManual ? manual : undefined });
  const chartData = plan.days.map((d, i) => ({
    giorno: `${WEEKDAYS_SHORT[d.weekday]} ${d.date.slice(8, 10)}/${d.date.slice(5, 7)}`,
    premi: dirty && isManual ? Number(manual[d.date]) || 0 : d.prizes,
    vinti: d.assigned,
    key: i,
  }));

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Premi del concorso" value={fmtNum(s.total_prizes)} hint={`${s.open_days} giorni di apertura`} icon={IconGift} />
        <StatCard label="Momenti generati" value={fmtNum(s.moments)} hint={generated ? `il ${fmtDateTime(plan.generated_at)}` : 'Piano non generato'} icon={IconDice5} color={generated ? 'teal' : 'gray'} />
        <StatCard label="Vinti / in attesa" value={`${fmtNum(s.assigned)} / ${fmtNum(s.due)}`} hint={s.expired ? `${fmtNum(s.expired)} scaduti` : 'In attesa = ora passata, nessuno ha ancora giocato'} icon={IconHourglass} color="orange" />
        <StatCard label="Prossimo momento" value={s.next_at ? fmtDateTime(s.next_at).slice(0, 16) : '—'} hint={`${fmtNum(s.remaining)} premi ancora in palio`} icon={IconClockHour4} color="indigo" />
      </SimpleGrid>

      {plan.prize_mode === 'multi' && <PrizeSummary plan={plan} />}

      {generated ? (
        <Alert color="teal" icon={<IconLock size={18} />} title="Piano vincite generato">
          <Group justify="space-between" align="flex-end">
            <Text size="sm">
              Distribuzione: {DAY_MODES.find((m) => m.value === settings.day_mode)?.label.toLowerCase()} · giornata {INTRADAY.find((m) => m.value === settings.intraday)?.label.toLowerCase()} · momenti non vinti:{' '}
              {ROLLOVER.find((m) => m.value === settings.rollover)?.label.toLowerCase()}. Date, orari e numero premi sono bloccati.
            </Text>
            <Group>
              <Button component="a" href={`/api/contests/${id}/plan.xlsx`} download variant="light" leftSection={<IconFileSpreadsheet size={16} />}>
                Esporta Excel
              </Button>
              <ConfirmButton
                variant="light"
                leftSection={<IconRotate size={16} />}
                title="Annullare il piano vincite?"
                message="Tutti i momenti vincenti verranno eliminati. È possibile solo se nessun premio è ancora stato vinto: altrimenti usa Ripianifica, oppure Azzera nel Riepilogo. L'operazione resta nel registro."
                confirmLabel="Annulla piano"
                onConfirm={() => reset.mutate()}
                loading={reset.isPending}
                disabled={s.assigned > 0}
              >
                Annulla piano
              </ConfirmButton>
              {s.assigned > 0 && contest.status !== 'ended' && (
                <Button variant="light" color="orange" leftSection={<IconCalendarRepeat size={16} />} onClick={() => setDanger('replan')}>
                  Ripianifica
                </Button>
              )}
            </Group>
          </Group>
        </Alert>
      ) : (
        <Section title="Come distribuire i premi nel tempo" description="Scegli le regole, controlla la ripartizione per giorno e poi genera il piano.">
          <SimpleGrid cols={{ base: 1, md: 3 }} spacing="lg">
            <Choice title="Ripartizione tra i giorni" options={DAY_MODES} value={settings.day_mode} onChange={(v) => change({ day_mode: v })} />
            <Choice title="Distribuzione nella giornata" options={INTRADAY} value={settings.intraday} onChange={(v) => change({ intraday: v })} />
            <Choice title="Momenti non giocati" options={ROLLOVER} value={settings.rollover} onChange={(v) => change({ rollover: v })} />
          </SimpleGrid>
          <Group justify="flex-end" mt="md">
            {dirty && (
              <Button variant="default" onClick={() => setDirty(false)}>
                Annulla modifiche
              </Button>
            )}
            <Button variant="light" onClick={() => save.mutate({ body: saveBody() })} loading={save.isPending} disabled={!dirty}>
              Salva impostazioni
            </Button>
            <ConfirmButton
              color="indigo"
              leftSection={<IconDice5 size={16} />}
              title="Generare il piano vincite?"
              message={`Verranno estratti ${fmtNum(contest.total_prizes)} momenti vincenti (giorno, ora, minuto e secondo) con generatore crittografico. Dopo la generazione date, orari e numero premi saranno bloccati.`}
              confirmLabel="Genera"
              onConfirm={() => generate.mutate()}
              loading={generate.isPending}
              disabled={dirty || plan.problems.length > 0}
            >
              Genera piano
            </ConfirmButton>
          </Group>
          {dirty && (
            <Text size="xs" c="orange" ta="right" mt={4}>
              Salva le impostazioni prima di generare.
            </Text>
          )}
        </Section>
      )}

      {!generated && plan.problems.length > 0 && !dirty && (
        <Alert color="red" icon={<IconAlertTriangle size={18} />} title="Il piano non può ancora essere generato">
          {plan.problems.slice(0, 8).map((p) => (
            <div key={p}>{p}</div>
          ))}
        </Alert>
      )}

      <Section
        title="Premi per giorno"
        description={generated ? 'Momenti vincenti estratti per ogni giorno e quanti sono già stati vinti.' : 'Ripartizione proposta. Nei giorni passati o chiusi non vengono estratti momenti.'}
        right={
          isManual && !generated ? (
            <Badge size="lg" color={manualSum === contest.total_prizes ? 'teal' : 'red'} variant="light">
              {fmtNum(manualSum)} / {fmtNum(contest.total_prizes)}
            </Badge>
          ) : null
        }
      >
        <BarChart
          h={220}
          data={chartData}
          dataKey="giorno"
          series={generated ? [{ name: 'premi', label: 'Momenti', color: 'indigo.4' }, { name: 'vinti', label: 'Vinti', color: 'teal.6' }] : [{ name: 'premi', label: 'Premi', color: 'indigo.5' }]}
          withLegend={generated}
          tickLine="none"
          mb="md"
        />
        <Table.ScrollContainer minWidth={700} mah={460}>
          <Table striped stickyHeader verticalSpacing={4} fz="sm">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Giorno</Table.Th>
                <Table.Th>Orario</Table.Th>
                <Table.Th>Disponibile</Table.Th>
                <Table.Th ta="right">Premi</Table.Th>
                {generated && <Table.Th ta="right">Vinti</Table.Th>}
                {generated && <Table.Th ta="right">In attesa</Table.Th>}
                {generated && settings.rollover === 'same_day' && <Table.Th ta="right">Scaduti</Table.Th>}
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {plan.days.map((d) => (
                <Table.Tr key={d.date} c={d.closed || d.past ? 'dimmed' : undefined}>
                  <Table.Td style={{ whiteSpace: 'nowrap' }}>
                    {fmtDay(d.date)}
                    {d.exception?.note && (
                      <Badge size="xs" variant="light" color="orange" ml={6}>
                        {d.exception.note}
                      </Badge>
                    )}
                  </Table.Td>
                  <Table.Td>{d.closed ? 'Chiuso' : `${d.open}–${d.close}`}</Table.Td>
                  <Table.Td>{d.past ? 'Passato' : d.closed ? '—' : fmtDuration(d.available)}</Table.Td>
                  <Table.Td ta="right">
                    {isManual && !generated ? (
                      <NumberInput
                        size="xs"
                        w={90}
                        ml="auto"
                        min={0}
                        allowDecimal={false}
                        value={manual[d.date] ?? 0}
                        disabled={d.available <= 0}
                        onChange={(v) => {
                          setDirty(true);
                          setManual((m) => ({ ...m, [d.date]: Number(v) || 0 }));
                        }}
                      />
                    ) : (
                      fmtNum(d.prizes)
                    )}
                  </Table.Td>
                  {generated && <Table.Td ta="right">{fmtNum(d.assigned)}</Table.Td>}
                  {generated && <Table.Td ta="right">{d.due ? <Badge color="orange">{d.due}</Badge> : 0}</Table.Td>}
                  {generated && settings.rollover === 'same_day' && <Table.Td ta="right">{fmtNum(d.expired)}</Table.Td>}
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Table.ScrollContainer>
      </Section>

      {generated && <Moments contest={contest} />}
      <DangerModal contest={contest} action={danger} onClose={() => setDanger(null)} />
    </Stack>
  );
}

function Choice({ title, options, value, onChange }) {
  return (
    <Radio.Group label={title} value={value} onChange={onChange}>
      <Stack gap="xs" mt="xs">
        {options.map((o) => (
          <Radio.Card key={o.value} value={o.value} p="sm" radius="md" withBorder>
            <Group wrap="nowrap" align="flex-start" gap="sm">
              <Radio.Indicator />
              <div>
                <Text fw={600} size="sm">
                  {o.label}
                </Text>
                <Text size="xs" c="dimmed">
                  {o.hint}
                </Text>
              </div>
            </Group>
          </Radio.Card>
        ))}
      </Stack>
    </Radio.Group>
  );
}

/** Premi diversi per pista: momenti di ogni premio, distribuiti su tutto il concorso. */
function PrizeSummary({ plan }) {
  return (
    <Section
      title="Premi"
      description={
        plan.generated
          ? 'Ogni momento vincente ha il suo premio; i pezzi di ogni premio sono distribuiti in modo regolare su tutto il concorso.'
          : 'Alla generazione ogni momento riceverà un premio, con i pezzi di ogni premio distribuiti in modo regolare su tutto il concorso.'
      }
    >
      <Table verticalSpacing={4} fz="sm">
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Premio</Table.Th>
            <Table.Th ta="right">Pezzi</Table.Th>
            <Table.Th ta="right">Piste</Table.Th>
            {plan.generated && (
              <>
                <Table.Th ta="right">Vinti</Table.Th>
                <Table.Th ta="right">In attesa</Table.Th>
                <Table.Th ta="right">In palio</Table.Th>
                <Table.Th>Primo momento</Table.Th>
                <Table.Th>Ultimo momento</Table.Th>
              </>
            )}
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {plan.prizes.map((p) => (
            <Table.Tr key={p.id}>
              <Table.Td>
                <Group gap="xs" wrap="nowrap">
                  <ColorSwatch color={`var(--mantine-color-${p.color}-6)`} size={12} />
                  <Text fw={600} size="sm">
                    {p.name}
                  </Text>
                </Group>
              </Table.Td>
              <Table.Td ta="right">{fmtNum(p.quantity)}</Table.Td>
              <Table.Td ta="right">{fmtNum(p.slots)}</Table.Td>
              {plan.generated && (
                <>
                  <Table.Td ta="right">{fmtNum(p.won)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(p.due)}</Table.Td>
                  <Table.Td ta="right">{fmtNum(p.remaining)}</Table.Td>
                  <Table.Td className="mono">{p.first_at ? fmtDateTime(p.first_at).slice(0, 16) : '—'}</Table.Td>
                  <Table.Td className="mono">{p.last_at ? fmtDateTime(p.last_at).slice(0, 16) : '—'}</Table.Td>
                </>
              )}
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Section>
  );
}

function Moments({ contest }) {
  const id = String(contest.id);
  const [status, setStatus] = useState('');
  const [date, setDate] = useState(null);
  const [page, setPage] = useState(1);
  const qs = new URLSearchParams({ page, pageSize: 50, status, date: date ?? '' }).toString();
  const { data } = useApi(['contest', id, 'moments', qs], `/contests/${id}/moments?${qs}`);
  useEffect(() => setPage(1), [status, date]);

  return (
    <Section
      title="Momenti vincenti"
      description="Ora, minuto e secondo vincenti: vince la prima giocata effettuata dopo il momento."
      right={
        <Group gap="xs">
          <SegmentedControl
            size="xs"
            value={status}
            onChange={setStatus}
            data={[
              { value: '', label: 'Tutti' },
              { value: 'due', label: 'In attesa' },
              { value: 'won', label: 'Vinti' },
              { value: 'future', label: 'Futuri' },
              ...(contest.rollover === 'same_day' ? [{ value: 'expired', label: 'Scaduti' }] : []),
            ]}
          />
          <DatePickerInput size="xs" placeholder="Giorno" value={date} onChange={setDate} clearable minDate={contest.start_date} maxDate={contest.end_date} defaultDate={contest.start_date} valueFormat="DD/MM/YYYY" w={130} />
        </Group>
      }
    >
      <Table.ScrollContainer minWidth={700}>
        <Table striped verticalSpacing={4} fz="sm">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>N.</Table.Th>
              <Table.Th>Momento vincente</Table.Th>
              {contest.prize_mode === 'multi' && <Table.Th>Premio</Table.Th>}
              <Table.Th>Stato</Table.Th>
              <Table.Th>Vinto il</Table.Th>
              <Table.Th>Codice</Table.Th>
              <Table.Th>Consegna</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data?.rows.map((m) => (
              <Table.Tr key={m.id}>
                <Table.Td c="dimmed">{m.id}</Table.Td>
                <Table.Td className="mono">{fmtDateTime(m.win_at)}</Table.Td>
                {contest.prize_mode === 'multi' && <Table.Td>{m.prize}</Table.Td>}
                <Table.Td>
                  <MapBadge map={MOMENT} value={m.status} />
                </Table.Td>
                <Table.Td>{m.assigned_at ? fmtDateTime(m.assigned_at) : ''}</Table.Td>
                <Table.Td className="mono">{m.code}</Table.Td>
                <Table.Td>{m.delivery ? <MapBadge map={DELIVERY} value={m.delivery} /> : ''}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
      <Pager data={data} page={page} setPage={setPage} />
    </Section>
  );
}
