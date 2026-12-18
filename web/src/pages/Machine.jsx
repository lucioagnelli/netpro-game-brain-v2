import { useEffect, useMemo, useState } from 'react';
import { Title, Stack, SimpleGrid, TextInput, NumberInput, Select, Button, Group, Text, Alert, Textarea, Badge, Paper } from '@mantine/core';
import { IconInfoCircle, IconDeviceFloppy, IconSelectAll, IconX } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section, StatCard, ConfirmModal } from '../components/ui.jsx';
import { fmtNum } from '../format.js';

const BAUD = ['1200', '2400', '4800', '9600', '19200', '38400', '57600', '115200'];

export default function Machine() {
  const { data } = useApi(['machine'], '/machine');
  if (!data) return null;
  return (
    <Stack>
      <Title order={2}>Macchina</Title>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Piste" value={fmtNum(data.summary.slots)} hint={`${data.rows} ripiani × ${data.cols} piste`} />
        <StatCard label="Piste attive" value={fmtNum(data.summary.enabled)} color="teal" />
        <StatCard label="Capienza totale" value={fmtNum(data.summary.capacity)} hint="premi caricabili (piste attive)" color="indigo" />
        <StatCard label="Matricola" value={data.serial_number || '—'} hint={data.model || undefined} />
      </SimpleGrid>
      <SlotsEditor machine={data} />
      {/* key: il form si reinizializza solo dopo un salvataggio, non a ogni aggiornamento dei dati. */}
      <ConfigForm key={data.updated_at ?? 'new'} machine={data} />
    </Stack>
  );
}

function ConfigForm({ machine }) {
  const [v, setV] = useState(machine);
  const [confirm, setConfirm] = useState(false);
  const save = useAction({ method: 'PUT', path: '/machine', invalidate: [['machine']], success: 'Configurazione salvata' });
  // Il valore va letto subito dall'evento: dentro l'updater di setState l'evento non è più valido.
  const set = (k) => (x) => {
    const value = x?.currentTarget ? x.currentTarget.value : x;
    setV((s) => ({ ...s, [k]: value }));
  };
  const layoutChanged = v.rows !== machine.rows || v.cols !== machine.cols || v.numbering !== machine.numbering;
  const submit = () => save.mutate({ body: v });

  return (
    <SimpleGrid cols={{ base: 1, lg: 2 }}>
      <Section title="Dati e layout">
        <Stack>
          <SimpleGrid cols={2}>
            <TextInput label="Nome" value={v.name} onChange={set('name')} />
            <TextInput label="Matricola" value={v.serial_number} onChange={set('serial_number')} />
            <TextInput label="Modello" value={v.model} onChange={set('model')} />
            <NumberInput label="Capienza predefinita per nuove piste" value={v.default_capacity} onChange={set('default_capacity')} min={0} max={999} allowDecimal={false} />
            <NumberInput label="Ripiani" value={v.rows} onChange={set('rows')} min={1} max={20} allowDecimal={false} />
            <NumberInput label="Piste per ripiano" value={v.cols} onChange={set('cols')} min={1} max={20} allowDecimal={false} />
          </SimpleGrid>
          <Select
            label="Numerazione delle selezioni"
            value={v.numbering}
            onChange={set('numbering')}
            allowDeselect={false}
            data={[
              { value: 'rowcol', label: 'Riga + colonna (11, 12 … 68)' },
              { value: 'sequential', label: 'Progressiva (1, 2, 3 …)' },
            ]}
          />
          <Textarea label="Note" value={v.notes} onChange={set('notes')} autosize minRows={2} />
        </Stack>
      </Section>
      <Section title="Connessione seriale" description="Parametri della porta verso la macchina. Il protocollo verrà configurato quando sarà definito.">
        <Stack>
          <TextInput label="Porta" value={v.serial_port} onChange={set('serial_port')} placeholder="/dev/ttyUSB0" className="mono" />
          <SimpleGrid cols={2}>
            <Select label="Baud rate" value={String(v.baud_rate)} onChange={(x) => set('baud_rate')(Number(x))} data={BAUD} allowDeselect={false} />
            <Select label="Data bits" value={String(v.data_bits)} onChange={(x) => set('data_bits')(Number(x))} data={['5', '6', '7', '8']} allowDeselect={false} />
            <Select
              label="Parità"
              value={v.parity}
              onChange={set('parity')}
              allowDeselect={false}
              data={[
                { value: 'none', label: 'Nessuna (N)' },
                { value: 'even', label: 'Pari (E)' },
                { value: 'odd', label: 'Dispari (O)' },
              ]}
            />
            <Select label="Stop bits" value={String(v.stop_bits)} onChange={(x) => set('stop_bits')(Number(x))} data={['1', '2']} allowDeselect={false} />
          </SimpleGrid>
          <Text size="sm" c="dimmed">
            Impostazione attuale: <span className="mono">{`${v.baud_rate} ${v.data_bits}${{ none: 'N', even: 'E', odd: 'O' }[v.parity]}${v.stop_bits}`}</span>
          </Text>
        </Stack>
      </Section>
      <Group justify="flex-end" style={{ gridColumn: '1 / -1' }}>
        <Button leftSection={<IconDeviceFloppy size={16} />} onClick={() => (layoutChanged ? setConfirm(true) : submit())} loading={save.isPending}>
          Salva configurazione
        </Button>
      </Group>
      <ConfirmModal
        opened={confirm}
        onClose={() => setConfirm(false)}
        title="Cambiare il layout della macchina?"
        message="Le piste vengono ricreate: quelle nelle stesse posizioni mantengono capienza e impostazioni; se cambia la numerazione o il numero di piste per ripiano i codici di selezione vengono ricalcolati."
        confirmLabel="Salva"
        color="indigo"
        onConfirm={submit}
      />
    </SimpleGrid>
  );
}

function SlotsEditor({ machine }) {
  const [selected, setSelected] = useState(new Set());
  const [capacity, setCapacity] = useState('');
  const [spring, setSpring] = useState('');
  const [code, setCode] = useState('');
  const save = useAction({ method: 'PUT', path: '/machine/slots', invalidate: [['machine']], success: 'Piste aggiornate', onSuccess: () => setSelected(new Set()) });
  const rows = useMemo(() => {
    const r = [];
    for (let i = 1; i <= machine.rows; i++) r.push(machine.slots.filter((s) => s.row_idx === i));
    return r;
  }, [machine]);
  const sel = machine.slots.filter((s) => selected.has(s.id));
  const single = sel.length === 1 ? sel[0] : null;

  useEffect(() => {
    // Precompila il pannello con i valori comuni alle piste selezionate.
    const same = (k) => (sel.length && sel.every((s) => s[k] === sel[0][k]) ? sel[0][k] : '');
    setCapacity(same('capacity'));
    setSpring(same('spring'));
    setCode(single ? single.code : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected, machine]);

  // Clic: seleziona solo quella pista (o deseleziona). Ctrl/Shift+clic: aggiunge o toglie.
  const toggle = (id, e) =>
    setSelected((cur) => {
      if (e?.shiftKey || e?.ctrlKey || e?.metaKey) {
        const n = new Set(cur);
        if (n.has(id)) n.delete(id);
        else n.add(id);
        return n;
      }
      return cur.size === 1 && cur.has(id) ? new Set() : new Set([id]);
    });
  const selectRow = (r) => setSelected(new Set(rows[r].map((s) => s.id)));
  const apply = (patch) => save.mutate({ body: { slots: sel.map((s) => ({ id: s.id, ...patch })) } });

  return (
    <Section
      title="Piste"
      description="Vista frontale della macchina. Clicca una pista per modificarla; Ctrl/Shift+clic o clic sul numero del ripiano per selezionarne più di una. La capienza dipende dal passo della molla."
      right={
        <Group gap="xs">
          <Button size="xs" variant="subtle" leftSection={<IconSelectAll size={14} />} onClick={() => setSelected(new Set(machine.slots.map((s) => s.id)))}>
            Tutte
          </Button>
          {selected.size > 0 && (
            <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => setSelected(new Set())}>
              Deseleziona
            </Button>
          )}
        </Group>
      }
    >
      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        <div style={{ gridColumn: 'span 2' }}>
          <div className="vend" style={{ gridTemplateColumns: `28px repeat(${machine.cols}, minmax(52px, 1fr))` }}>
            {rows.map((r, i) => (
              <Row key={i} index={i} slots={r} selected={selected} toggle={toggle} selectRow={selectRow} />
            ))}
          </div>
        </div>
        <Paper withBorder p="md" radius="md">
          {sel.length === 0 ? (
            <Alert color="gray" icon={<IconInfoCircle size={16} />}>
              Seleziona una o più piste per impostare capienza, tipo di molla, codice di selezione o disattivarle.
            </Alert>
          ) : (
            <Stack>
              <Group justify="space-between">
                <Text fw={700}>{single ? `Pista ${single.code}` : `${sel.length} piste selezionate`}</Text>
                <Badge variant="light">{fmtNum(sel.filter((s) => s.enabled).reduce((a, s) => a + s.capacity, 0))} pezzi</Badge>
              </Group>
              {single && <TextInput label="Codice selezione" description="Il numero inviato alla macchina" value={code} onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))} className="mono" />}
              <NumberInput label="Capienza (pezzi)" value={capacity} onChange={setCapacity} min={0} max={999} allowDecimal={false} placeholder={sel.length > 1 ? 'valori diversi' : undefined} />
              <TextInput label="Molla / passo" placeholder="es. passo 10, molla larga" value={spring} onChange={(e) => setSpring(e.currentTarget.value)} />
              <Button
                onClick={() =>
                  apply({
                    ...(capacity !== '' ? { capacity: Number(capacity) } : {}),
                    // Con più piste un campo vuoto significa "lascia com'è"; con una sola si può svuotare.
                    ...(single || spring !== '' ? { spring } : {}),
                    ...(single && code ? { code } : {}),
                  })
                }
                loading={save.isPending}
              >
                Applica
              </Button>
              <Group grow>
                <Button variant="light" color="teal" onClick={() => apply({ enabled: true })} disabled={sel.every((s) => s.enabled)}>
                  Attiva
                </Button>
                <Button variant="light" color="gray" onClick={() => apply({ enabled: false })} disabled={sel.every((s) => !s.enabled)}>
                  Disattiva
                </Button>
              </Group>
            </Stack>
          )}
        </Paper>
      </SimpleGrid>
    </Section>
  );
}

function Row({ index, slots, selected, toggle, selectRow }) {
  return (
    <>
      <div className="vend-shelf-label" style={{ cursor: 'pointer' }} onClick={() => selectRow(index)} title="Seleziona il ripiano">
        R{index + 1}
      </div>
      {slots.map((s) => (
        <div key={s.id} className={`vend-slot${selected.has(s.id) ? ' selected' : ''}${s.enabled ? '' : ' disabled'}`} onClick={(e) => toggle(s.id, e)}>
          <div className="vend-code">{s.code}</div>
          {s.spring && <div className="vend-spring">{s.spring}</div>}
          <div className="vend-cap">{s.enabled ? `${s.capacity} pz` : 'off'}</div>
        </div>
      ))}
    </>
  );
}

