import { useState } from 'react';
import { TextInput, NumberInput, Textarea, Button, Group, SimpleGrid, Stack, Alert } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconLock } from '@tabler/icons-react';
import { useApi } from '../api.js';

const EMPTY = { code: '', name: '', venue: '', city: '', address: '', start_date: null, end_date: null, total_prizes: 100, notes: '' };

/** Dati anagrafici del concorso (creazione e modifica). */
export default function ContestForm({ initial, onSubmit, loading, submitLabel = 'Salva', locked = false }) {
  const [v, setV] = useState({ ...EMPTY, ...initial });
  // Il valore va letto subito dall'evento: dentro l'updater di setState l'evento non è più valido.
  const set = (k) => (val) => {
    const value = val?.currentTarget ? val.currentTarget.value : val;
    setV((s) => ({ ...s, [k]: value }));
  };
  const range = [v.start_date, v.end_date];
  const machine = useApi(['machine'], '/machine');
  const capacity = machine.data?.summary.capacity ?? 0;
  const prizes = Number(v.total_prizes) || 0;
  // Con premi diversi per pista il totale è la somma dei premi definiti nella scheda Premi.
  const multi = v.prize_mode === 'multi';
  const capacityHint = multi
    ? 'Somma dei premi definiti nella scheda Premi'
    : capacity
    ? prizes > capacity
      ? `Capienza macchina ${capacity} pezzi: servono almeno ${Math.ceil(prizes / capacity) - 1} refill`
      : `Capienza macchina ${capacity} pezzi: nessun refill necessario`
    : undefined;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        onSubmit({ ...v, total_prizes: Number(v.total_prizes) });
      }}
    >
      <Stack>
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <TextInput label="Nome del concorso" value={v.name} onChange={set('name')} required />
          <TextInput label="Codice univoco" description="Vuoto = generato automaticamente" value={v.code} onChange={set('code')} styles={{ input: { textTransform: 'uppercase' } }} />
          <TextInput label="Centro commerciale" value={v.venue} onChange={set('venue')} required />
          <TextInput label="Città" value={v.city} onChange={set('city')} />
        </SimpleGrid>
        <TextInput label="Indirizzo / posizione della macchina" value={v.address} onChange={set('address')} />
        {locked && (
          <Alert color="yellow" icon={<IconLock size={16} />} p="xs">
            Piano vincite generato: date e numero premi sono bloccati. Per modificarli annulla il piano.
          </Alert>
        )}
        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <DatePickerInput
            type="range"
            label="Periodo del concorso"
            placeholder="Data inizio – data fine"
            valueFormat="DD/MM/YYYY"
            value={range}
            onChange={([s, e]) => setV((x) => ({ ...x, start_date: s, end_date: e }))}
            allowSingleDateInRange
            disabled={locked}
            required
          />
          <NumberInput label="Numero massimo di premi del concorso" description={capacityHint} value={v.total_prizes} onChange={set('total_prizes')} min={0} max={1000000} thousandSeparator="." decimalSeparator="," allowDecimal={false} disabled={locked || multi} required />
        </SimpleGrid>
        <Textarea label="Note" value={v.notes} onChange={set('notes')} autosize minRows={2} />
        <Group justify="flex-end">
          <Button type="submit" loading={loading} disabled={!v.start_date || !v.end_date}>
            {submitLabel}
          </Button>
        </Group>
      </Stack>
    </form>
  );
}
