import { useState } from 'react';
import { TextInput, NumberInput, Textarea, Button, Group, SimpleGrid, Stack, Alert, Radio, Text } from '@mantine/core';
import { DatePickerInput } from '@mantine/dates';
import { IconLock } from '@tabler/icons-react';
import { useApi } from '../api.js';

const EMPTY = { code: '', name: '', venue: '', city: '', address: '', start_date: null, end_date: null, total_prizes: 100, notes: '', use_codes: true, play_pause_s: 0 };

/** Dati anagrafici del concorso (creazione e modifica). */
export default function ContestForm({ initial, onSubmit, loading, submitLabel = 'Salva', locked = false, playModeLocked = false }) {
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
        onSubmit({ ...v, total_prizes: Number(v.total_prizes), play_pause_s: Number(v.play_pause_s) || 0 });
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
        <Radio.Group
          label="Avvio della giocata"
          description={playModeLocked ? 'Il concorso ha già delle giocate: per cambiarlo bisogna prima azzerare il concorso.' : undefined}
          value={v.use_codes ? 'codes' : 'touch'}
          onChange={(x) => setV((s) => ({ ...s, use_codes: x === 'codes' }))}
        >
          <Stack gap={6} mt={6}>
            <Radio value="codes" disabled={playModeLocked} label="Con codice di gioco" description="Il cliente inserisce un codice a 6 cifre, valido una volta sola (codici generati nella scheda Codici)." />
            <Radio value="touch" disabled={playModeLocked} label="Con un tocco dello schermo, senza codice" description="Il cliente tocca la copertina e la giocata parte subito." />
          </Stack>
        </Radio.Group>
        {!v.use_codes && (
          <NumberInput
            label="Pausa minima tra due giocate (secondi)"
            description="Evita che una persona giochi di continuo: per questi secondi dopo una giocata il touchscreen chiede di attendere. 0 = nessuna pausa."
            value={v.play_pause_s}
            onChange={set('play_pause_s')}
            min={0}
            max={3600}
            allowDecimal={false}
            maw={320}
          />
        )}
        {!v.use_codes && (
          <Text size="xs" c="dimmed">
            Senza codici chiunque può giocare quante volte vuole: le vincite restano quelle del piano (ora, minuto e secondo vincente), ma conviene che la macchina sia presidiata.
          </Text>
        )}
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
