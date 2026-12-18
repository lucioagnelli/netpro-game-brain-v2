import { useEffect, useState } from 'react';
import { Table, Switch, Group, Button, Stack, Alert, TextInput, ActionIcon, Text, SimpleGrid } from '@mantine/core';
import { TimeInput, DatePickerInput } from '@mantine/dates';
import { IconLock, IconTrash, IconPlus, IconCopy } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section } from '../../components/ui.jsx';
import { WEEKDAYS, fmtDay } from '../../format.js';

export default function Hours({ contest }) {
  const id = String(contest.id);
  const { data } = useApi(['contest', id, 'schedule'], `/contests/${id}/schedule`);
  const [weekly, setWeekly] = useState(null);
  const [exceptions, setExceptions] = useState([]);
  const [dirty, setDirty] = useState(false);
  const locked = !!contest.plan_generated_at;
  const save = useAction({
    method: 'PUT',
    path: `/contests/${id}/schedule`,
    invalidate: [['contest', id]],
    success: 'Orari salvati',
    onSuccess: () => setDirty(false),
  });

  // Carica i dati del server solo se non ci sono modifiche locali in corso.
  useEffect(() => {
    if (data && !dirty) {
      setWeekly(data.weekly);
      setExceptions(data.exceptions);
    }
  }, [data, dirty]);

  if (!weekly) return null;

  const setDay = (wd, patch) => {
    setDirty(true);
    setWeekly((w) => w.map((d) => (d.weekday === wd ? { ...d, ...patch } : d)));
  };
  const copyMonday = () => {
    const mon = weekly[0];
    setDirty(true);
    setWeekly((w) => w.map((d) => (d.weekday >= 2 && d.weekday <= 6 ? { ...d, closed: mon.closed, open_time: mon.open_time, close_time: mon.close_time } : d)));
  };
  const setExc = (i, patch) => {
    setDirty(true);
    setExceptions((list) => list.map((e, j) => (j === i ? { ...e, ...patch } : e)));
  };

  return (
    <Stack>
      {locked && (
        <Alert color="yellow" icon={<IconLock size={16} />}>
          Il piano vincite è già stato generato su questi orari. Per modificarli annulla prima il piano (scheda Piano vincite).
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, lg: 2 }}>
        <Section
          title="Orario settimanale del centro commerciale"
          description="I momenti vincenti vengono estratti solo durante l'apertura."
          right={
            <Button size="xs" variant="subtle" leftSection={<IconCopy size={14} />} onClick={copyMonday} disabled={locked}>
              Copia lunedì su mar–sab
            </Button>
          }
        >
          <Table verticalSpacing={6}>
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Giorno</Table.Th>
                <Table.Th>Aperto</Table.Th>
                <Table.Th>Apertura</Table.Th>
                <Table.Th>Chiusura</Table.Th>
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {weekly.map((d) => (
                <Table.Tr key={d.weekday}>
                  <Table.Td fw={600}>{WEEKDAYS[d.weekday]}</Table.Td>
                  <Table.Td>
                    <Switch checked={!d.closed} onChange={(e) => setDay(d.weekday, { closed: !e.currentTarget.checked, open_time: d.open_time ?? '09:00', close_time: d.close_time ?? '21:00' })} disabled={locked} />
                  </Table.Td>
                  <Table.Td>
                    <TimeInput value={d.open_time ?? ''} onChange={(e) => setDay(d.weekday, { open_time: e.currentTarget.value })} disabled={locked || d.closed} w={110} />
                  </Table.Td>
                  <Table.Td>
                    <TimeInput value={d.close_time ?? ''} onChange={(e) => setDay(d.weekday, { close_time: e.currentTarget.value })} disabled={locked || d.closed} w={110} />
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        </Section>

        <Section
          title="Eccezioni di calendario"
          description="Festività, chiusure straordinarie, aperture serali o ridotte."
          right={
            <Button
              size="xs"
              variant="light"
              leftSection={<IconPlus size={14} />}
              disabled={locked}
              onClick={() => {
                setDirty(true);
                setExceptions((l) => [...l, { date: null, closed: true, open_time: '09:00', close_time: '21:00', note: '' }]);
              }}
            >
              Aggiungi
            </Button>
          }
        >
          {exceptions.length === 0 && (
            <Text size="sm" c="dimmed">
              Nessuna eccezione: vale l'orario settimanale per tutto il periodo.
            </Text>
          )}
          <Stack gap="xs">
            {exceptions.map((e, i) => (
              <Group key={i} gap="xs" align="flex-end" wrap="wrap">
                <DatePickerInput
                  label={i === 0 ? 'Data' : undefined}
                  value={e.date}
                  onChange={(v) => setExc(i, { date: v })}
                  minDate={contest.start_date}
                  maxDate={contest.end_date}
                  defaultDate={contest.start_date}
                  valueFormat="ddd DD/MM/YYYY"
                  w={170}
                  disabled={locked}
                />
                <Switch label="Chiuso" checked={e.closed} onChange={(ev) => setExc(i, { closed: ev.currentTarget.checked })} disabled={locked} mb={8} />
                {!e.closed && (
                  <>
                    <TimeInput label={i === 0 ? 'Apre' : undefined} value={e.open_time ?? ''} onChange={(ev) => setExc(i, { open_time: ev.currentTarget.value })} w={100} disabled={locked} />
                    <TimeInput label={i === 0 ? 'Chiude' : undefined} value={e.close_time ?? ''} onChange={(ev) => setExc(i, { close_time: ev.currentTarget.value })} w={100} disabled={locked} />
                  </>
                )}
                <TextInput label={i === 0 ? 'Nota' : undefined} placeholder="es. Natale" value={e.note} onChange={(ev) => setExc(i, { note: ev.currentTarget.value })} style={{ flex: 1, minWidth: 120 }} disabled={locked} />
                <ActionIcon
                  variant="subtle"
                  color="red"
                  mb={4}
                  disabled={locked}
                  onClick={() => {
                    setDirty(true);
                    setExceptions((l) => l.filter((_, j) => j !== i));
                  }}
                  aria-label="Rimuovi"
                >
                  <IconTrash size={16} />
                </ActionIcon>
              </Group>
            ))}
          </Stack>
          {exceptions.some((e) => e.date) && (
            <Text size="xs" c="dimmed" mt="xs">
              {exceptions
                .filter((e) => e.date)
                .map((e) => `${fmtDay(e.date)}: ${e.closed ? 'chiuso' : `${e.open_time}–${e.close_time}`}`)
                .join(' · ')}
            </Text>
          )}
        </Section>
      </SimpleGrid>
      <Group justify="flex-end">
        {dirty && (
          <Button variant="default" onClick={() => setDirty(false)}>
            Annulla modifiche
          </Button>
        )}
        <Button onClick={() => save.mutate({ body: { weekly, exceptions } })} loading={save.isPending} disabled={locked || !dirty}>
          Salva orari
        </Button>
      </Group>
    </Stack>
  );
}
