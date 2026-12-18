import { useEffect, useMemo, useRef, useState } from 'react';
import { Title, Stack, SimpleGrid, TextInput, NumberInput, Select, Button, Group, Text, Alert, Textarea, Badge, Paper } from '@mantine/core';
import { IconInfoCircle, IconDeviceFloppy, IconSelectAll, IconX } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section, StatCard, ConfirmModal } from '../components/ui.jsx';
import { fmtNum } from '../format.js';
import MachineComm from './MachineComm.jsx';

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
      <MachineComm machine={data} />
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
  const paint = useRef(null); // trascinamento in corso: { add: boolean, moved: boolean }
  const save = useAction({ method: 'PUT', path: '/machine/slots', invalidate: [['machine']], success: (m, vars) => `${vars.body.slots.length} piste aggiornate` });
  const rows = useMemo(() => {
    const r = [];
    for (let i = 1; i <= machine.rows; i++) r.push(machine.slots.filter((s) => s.row_idx === i));
    return r;
  }, [machine]);
  const sel = machine.slots.filter((s) => selected.has(s.id));
  const single = sel.length === 1 ? sel[0] : null;
  const selKey = [...selected].sort().join(',');

  useEffect(() => {
    // Precompila il pannello con i valori comuni alle piste selezionate.
    const same = (k) => (sel.length && sel.every((s) => s[k] === sel[0][k]) ? sel[0][k] : '');
    setCapacity(same('capacity'));
    setSpring(same('spring'));
    setCode(single ? single.code : '');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selKey, machine]);

  // Aggiunge o toglie un gruppo di piste: se sono già tutte selezionate le toglie, altrimenti le aggiunge.
  const toggleGroup = (ids) =>
    setSelected((cur) => {
      const n = new Set(cur);
      const all = ids.every((id) => n.has(id));
      for (const id of ids) {
        if (all) n.delete(id);
        else n.add(id);
      }
      return n;
    });
  const setOne = (id, add) =>
    setSelected((cur) => {
      if (cur.has(id) === add) return cur;
      const n = new Set(cur);
      if (add) n.add(id);
      else n.delete(id);
      return n;
    });

  // Clic o trascinamento (mouse e touch): la prima pista decide se si aggiunge o si toglie.
  const slotAt = (e) => {
    const el = document.elementFromPoint(e.clientX, e.clientY)?.closest('[data-slot]');
    return el ? Number(el.dataset.slot) : null;
  };
  const onPointerDown = (e) => {
    const id = slotAt(e);
    if (id == null) return;
    e.preventDefault();
    const add = !selected.has(id);
    paint.current = { add };
    setOne(id, add);
  };
  const onPointerMove = (e) => {
    if (!paint.current) return;
    const id = slotAt(e);
    if (id != null) setOne(id, paint.current.add);
  };
  useEffect(() => {
    const end = () => (paint.current = null);
    window.addEventListener('pointerup', end);
    window.addEventListener('pointercancel', end);
    return () => {
      window.removeEventListener('pointerup', end);
      window.removeEventListener('pointercancel', end);
    };
  }, []);

  const apply = (patch) => save.mutate({ body: { slots: sel.map((s) => ({ id: s.id, ...patch })) } });
  const applyFields = () =>
    apply({
      ...(capacity !== '' ? { capacity: Number(capacity) } : {}),
      // Con più piste un campo vuoto significa "lascia com'è"; con una sola si può svuotare.
      ...(single || spring !== '' ? { spring } : {}),
      ...(single && code ? { code } : {}),
    });
  const capacities = [...new Set(machine.slots.map((s) => s.capacity))].sort((a, b) => a - b);
  const allIds = machine.slots.map((s) => s.id);

  return (
    <Section
      title="Piste"
      description="Vista frontale della macchina. Clicca le piste (o trascina sopra più piste) per selezionarle; clicca R1, R2… o il numero di colonna per un'intera fila. Poi imposta la capienza per tutte insieme."
    >
      <Group gap="xs" mb="sm">
        <Button size="xs" variant="light" leftSection={<IconSelectAll size={14} />} onClick={() => setSelected(new Set(allIds))}>
          Tutte
        </Button>
        <Button size="xs" variant="light" onClick={() => setSelected(new Set(machine.slots.filter((s) => s.enabled).map((s) => s.id)))}>
          Solo attive
        </Button>
        <Button size="xs" variant="light" onClick={() => setSelected((cur) => new Set(allIds.filter((id) => !cur.has(id))))}>
          Inverti
        </Button>
        {capacities.length > 1 &&
          capacities.map((c) => (
            <Button key={c} size="xs" variant="subtle" onClick={() => setSelected(new Set(machine.slots.filter((s) => s.capacity === c).map((s) => s.id)))}>
              da {c} pz
            </Button>
          ))}
        <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
          Deseleziona
        </Button>
      </Group>
      <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
        <div style={{ gridColumn: 'span 2' }}>
          <div
            className="vend"
            style={{ gridTemplateColumns: `28px repeat(${machine.cols}, minmax(52px, 1fr))`, touchAction: 'none' }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
          >
            <div />
            {Array.from({ length: machine.cols }, (_, c) => (
              <div
                key={c}
                className="vend-col-label"
                title="Seleziona la colonna"
                onClick={() => toggleGroup(machine.slots.filter((s) => s.col_idx === c + 1).map((s) => s.id))}
              >
                {c + 1}
              </div>
            ))}
            {rows.map((r, i) => (
              <Row key={i} index={i} slots={r} selected={selected} onRow={() => toggleGroup(r.map((s) => s.id))} />
            ))}
          </div>
        </div>
        <Paper withBorder p="md" radius="md">
          {sel.length === 0 ? (
            <Alert color="gray" icon={<IconInfoCircle size={16} />}>
              Seleziona una o più piste per impostare capienza, tipo di molla, codice di selezione o disattivarle.
            </Alert>
          ) : (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                applyFields();
              }}
            >
              <Stack>
                <Group justify="space-between">
                  <Text fw={700}>{single ? `Pista ${single.code}` : `${sel.length} piste selezionate`}</Text>
                  <Badge variant="light">{fmtNum(sel.filter((s) => s.enabled).reduce((a, s) => a + s.capacity, 0))} pezzi</Badge>
                </Group>
                {!single && (
                  <Text size="xs" c="dimmed" lineClamp={3}>
                    {sel.map((s) => s.code).join(', ')}
                  </Text>
                )}
                {single && <TextInput label="Codice selezione" description="Il numero inviato alla macchina" value={code} onChange={(e) => setCode(e.currentTarget.value.replace(/\D/g, ''))} className="mono" />}
                <NumberInput
                  label={single ? 'Capienza (pezzi)' : 'Capienza per ogni pista (pezzi)'}
                  description={!single && capacity === '' ? 'Le piste selezionate hanno capienze diverse: lascia vuoto per non cambiarle' : undefined}
                  value={capacity}
                  onChange={setCapacity}
                  min={0}
                  max={999}
                  allowDecimal={false}
                  placeholder={sel.length > 1 ? 'valori diversi' : undefined}
                />
                <TextInput label="Molla / passo" placeholder={sel.length > 1 && spring === '' ? 'lascia vuoto per non cambiare' : 'es. passo 10, molla larga'} value={spring} onChange={(e) => setSpring(e.currentTarget.value)} />
                <Button type="submit" loading={save.isPending}>
                  Applica a {single ? 'questa pista' : `${sel.length} piste`}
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
            </form>
          )}
        </Paper>
      </SimpleGrid>
    </Section>
  );
}

function Row({ index, slots, selected, onRow }) {
  return (
    <>
      <div className="vend-shelf-label" onClick={onRow} title="Seleziona il ripiano">
        R{index + 1}
      </div>
      {slots.map((s) => (
        <div key={s.id} data-slot={s.id} className={`vend-slot${selected.has(s.id) ? ' selected' : ''}${s.enabled ? '' : ' disabled'}`}>
          <div className="vend-code">{s.code}</div>
          {s.spring && <div className="vend-spring">{s.spring}</div>}
          <div className="vend-cap">{s.enabled ? `${s.capacity} pz` : 'off'}</div>
        </div>
      ))}
    </>
  );
}
