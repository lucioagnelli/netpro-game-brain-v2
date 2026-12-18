import { useCallback, useEffect, useRef, useState } from 'react';
import { Badge, Button, Group, NumberInput, Paper, ScrollArea, SegmentedControl, Select, SimpleGrid, Stack, Switch, Text, Autocomplete, Alert, Code } from '@mantine/core';
import { IconPlugConnected, IconRefresh, IconBulb, IconPackageExport, IconHandFinger, IconDeviceFloppy, IconInfoCircle, IconTrash } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useApi, useAction } from '../api.js';
import { useMachineEvents } from '../live.js';
import { Section } from '../components/ui.jsx';

const STATUS = {
  connected: { color: 'teal', label: 'Connessa' },
  error: { color: 'red', label: 'Errore' },
  off: { color: 'gray', label: 'Spenta' },
};

const DIR = {
  tx: { label: '→', color: 'blue' },
  rx: { label: '←', color: 'teal' },
  info: { label: '·', color: 'gray' },
  error: { label: '!', color: 'red' },
};

function StatusBadge({ s }) {
  const st = STATUS[s?.status] ?? STATUS.off;
  return (
    <Badge color={st.color} variant="light">
      {st.label}
    </Badge>
  );
}

/** Comunicazione con la macchina: impostazioni, stato delle porte, prove e traffico in tempo reale. */
export default function MachineComm({ machine }) {
  const { data, refetch } = useApi(['machine-status'], '/machine/status');
  const [status, setStatus] = useState(null);
  const [log, setLog] = useState([]);
  const [pressed, setPressed] = useState(null);

  useEffect(() => {
    if (!data) return;
    setStatus(data.status);
    setLog(data.log);
  }, [data]);

  const onEvent = useCallback((type, msg) => {
    if (type === 'machine-status') setStatus(msg.status);
    if (type === 'machine-log') setLog((l) => (l.some((x) => x.id === msg.entry.id) ? l : [...l.slice(-299), msg.entry]));
    if (type === 'machine-button') setPressed(Date.now());
  }, []);
  useMachineEvents(onEvent);

  return (
    <Section title="Comunicazione con la macchina">
      <Stack>
        <CommForm key={machine.updated_at ?? 'new'} machine={machine} onSaved={refetch} />
        {status && <StatusPanel status={status} machine={machine} pressed={pressed} onReconnect={refetch} />}
        <TrafficLog log={log} onClear={() => setLog([])} />
      </Stack>
    </Section>
  );
}

function CommForm({ machine, onSaved }) {
  const [v, setV] = useState(machine);
  const set = (k) => (x) => {
    const val = x?.currentTarget ? (x.currentTarget.type === 'checkbox' ? x.currentTarget.checked : x.currentTarget.value) : x;
    setV((s) => ({ ...s, [k]: val }));
  };
  const { data: ports } = useApi(['machine-ports'], '/machine/ports');
  const save = useAction({ method: 'PUT', path: '/machine/comm', invalidate: [['machine']], success: 'Impostazioni di comunicazione salvate', onSuccess: onSaved });
  const portOptions = (ports ?? []).map((p) => p.path);

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <div>
          <Text size="sm" fw={500} mb={4}>
            Modalità
          </Text>
          <SegmentedControl
            value={v.driver}
            onChange={set('driver')}
            data={[
              { value: 'none', label: 'Disattivata' },
              { value: 'simulator', label: 'Simulatore' },
              { value: 'serial', label: 'Porte seriali' },
            ]}
          />
          <Text size="xs" c="dimmed" mt={4}>
            {v.driver === 'none' && 'Nessun comando alla macchina: le vincite restano "da consegnare" e si confermano a mano.'}
            {v.driver === 'simulator' && 'Macchina e Arduino simulati: le vincite vengono "erogate" senza hardware. Per provare il flusso completo.'}
            {v.driver === 'serial' && `Comandi reali alla Adimac su ${machine.serial_port} (${machine.baud_rate} baud, ${machine.data_bits}${machine.parity[0].toUpperCase()}${machine.stop_bits}). Porta e parametri si impostano in "Configurazione".`}
          </Text>
        </div>

        <SimpleGrid cols={{ base: 1, sm: 2 }}>
          <Select
            label="Conferma di erogazione (aa 30 aa)"
            value={v.ack_mode}
            onChange={set('ack_mode')}
            allowDeselect={false}
            data={[
              { value: 'log', label: 'Attendi e annota (consigliato finché non è verificata)' },
              { value: 'required', label: 'Obbligatoria: senza conferma l\'erogazione è fallita' },
              { value: 'none', label: 'Non attendere' },
            ]}
          />
          <NumberInput label="Attesa conferma (ms)" value={v.ack_timeout_ms} onChange={set('ack_timeout_ms')} min={200} max={60000} step={500} disabled={v.ack_mode === 'none'} />
        </SimpleGrid>

        <Switch label="Arduino collegato (pulsante ed effetti LED)" checked={!!v.arduino_enabled} onChange={set('arduino_enabled')} />
        {v.arduino_enabled && (
          <SimpleGrid cols={{ base: 1, sm: 4 }}>
            <Autocomplete label="Porta Arduino" value={v.arduino_port} onChange={set('arduino_port')} data={portOptions} placeholder="/dev/ttyACM0" />
            <Select label="Baud rate" value={String(v.arduino_baud)} onChange={(x) => setV((s) => ({ ...s, arduino_baud: Number(x) }))} data={['1200', '2400', '4800', '9600', '19200', '38400', '57600', '115200']} allowDeselect={false} />
            <Switch label="Effetto LED prima di erogare" checked={!!v.led_fx} onChange={set('led_fx')} mt={28} />
            <NumberInput label="Attesa fine effetto (ms)" value={v.led_timeout_ms} onChange={set('led_timeout_ms')} min={500} max={120000} step={500} disabled={!v.led_fx} />
          </SimpleGrid>
        )}
        {ports && ports.length > 0 && (
          <Text size="xs" c="dimmed">
            Porte rilevate: {ports.map((p) => `${p.path}${p.manufacturer ? ` (${p.manufacturer})` : ''}`).join(', ')}
          </Text>
        )}
        {ports && ports.length === 0 && (
          <Text size="xs" c="dimmed">
            Nessuna porta seriale USB rilevata su questo Raspberry.
          </Text>
        )}
        <Group justify="flex-end">
          <Button leftSection={<IconDeviceFloppy size={16} />} loading={save.isPending} onClick={() => save.mutate({ body: v })}>
            Salva e riconnetti
          </Button>
        </Group>
      </Stack>
    </Paper>
  );
}

function StatusPanel({ status, machine, pressed, onReconnect }) {
  const slots = machine.slots.filter((s) => s.enabled).map((s) => s.code);
  const [code, setCode] = useState(slots[0] ?? null);
  const reconnect = useAction({ path: '/machine/reconnect', onSuccess: onReconnect, success: 'Riconnessione eseguita' });
  const vend = useAction({
    path: '/machine/test/vend',
    onSuccess: (r) =>
      notifications.show({
        color: r.ok ? (r.acked === false ? 'yellow' : 'teal') : 'red',
        message: `Pista ${r.code}: ${r.acked === true ? `conferma ricevuta in ${r.ms} ms` : r.acked === false ? 'comando inviato, nessuna conferma' : 'comando inviato'}`,
      }),
  });
  const led = useAction({ path: '/machine/test/led', onSuccess: (r) => notifications.show({ color: r.ended ? 'teal' : 'yellow', message: r.ended ? 'Effetto LED terminato (E ricevuto)' : 'Nessuna risposta E dall\'Arduino' }) });
  const press = useAction({ path: '/machine/sim/button' });
  const off = status.driver === 'none';
  const [flash, setFlash] = useState(false);
  const flashTimer = useRef(null);
  useEffect(() => {
    if (!pressed) return undefined;
    setFlash(true);
    clearTimeout(flashTimer.current);
    flashTimer.current = setTimeout(() => setFlash(false), 1500);
    return () => clearTimeout(flashTimer.current);
  }, [pressed]);

  return (
    <Paper withBorder p="md">
      <Stack gap="sm">
        <SimpleGrid cols={{ base: 1, sm: 3 }}>
          <div>
            <Text size="xs" c="dimmed">
              Adimac
            </Text>
            <Group gap="xs">
              <StatusBadge s={off ? null : status.adimac} />
              <Text size="sm">{status.adimac.path ?? '—'}</Text>
            </Group>
            {status.adimac.error && (
              <Text size="xs" c="red">
                {status.adimac.error}
              </Text>
            )}
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Arduino
            </Text>
            <Group gap="xs">
              <StatusBadge s={off || !status.arduino.enabled ? null : status.arduino} />
              <Text size="sm">{status.arduino.enabled ? (status.arduino.path ?? '—') : 'non collegato'}</Text>
              {flash && (
                <Badge color="orange" leftSection={<IconHandFinger size={12} />}>
                  Pulsante premuto
                </Badge>
              )}
            </Group>
            {status.arduino.error && (
              <Text size="xs" c="red">
                {status.arduino.error}
              </Text>
            )}
          </div>
          <div>
            <Text size="xs" c="dimmed">
              Ultima erogazione
            </Text>
            <Text size="sm">
              {status.last_vend
                ? `${status.last_vend.at.slice(11)} · pista ${status.last_vend.code} · ${status.last_vend.acked === true ? 'confermata' : status.last_vend.acked === false ? 'senza conferma' : 'inviata'}`
                : '—'}
              {status.busy && (
                <Badge ml="xs" color="blue" variant="light">
                  in corso{status.queue > 1 ? ` (+${status.queue - 1} in coda)` : ''}
                </Badge>
              )}
            </Text>
          </div>
        </SimpleGrid>

        {!off && (
          <Group align="flex-end" wrap="wrap">
            <Button variant="default" leftSection={<IconRefresh size={16} />} loading={reconnect.isPending} onClick={() => reconnect.mutate()}>
              Riconnetti
            </Button>
            <Select label="Pista" w={110} value={code} onChange={setCode} data={slots} searchable allowDeselect={false} />
            <Button
              color="orange"
              variant="light"
              leftSection={<IconPackageExport size={16} />}
              loading={vend.isPending}
              disabled={!code}
              onClick={() => {
                if (status.driver === 'serial' && !window.confirm(`Erogare davvero un pezzo dalla pista ${code}? Non viene registrata alcuna giocata.`)) return;
                vend.mutate({ body: { code } });
              }}
            >
              Erogazione di prova
            </Button>
            {status.arduino.enabled && (
              <Button variant="light" leftSection={<IconBulb size={16} />} loading={led.isPending} onClick={() => led.mutate()}>
                Prova effetto LED
              </Button>
            )}
            {status.driver === 'simulator' && status.arduino.enabled && (
              <Button variant="subtle" leftSection={<IconHandFinger size={16} />} onClick={() => press.mutate()}>
                Simula pulsante
              </Button>
            )}
          </Group>
        )}
        {status.driver === 'serial' && (
          <Alert variant="light" color="yellow" icon={<IconInfoCircle size={16} />} p="xs">
            L'erogazione di prova fa uscire davvero un pezzo dalla macchina e non viene conteggiata nelle scorte del concorso.
          </Alert>
        )}
      </Stack>
    </Paper>
  );
}

function TrafficLog({ log, onClear }) {
  const viewport = useRef(null);
  useEffect(() => {
    viewport.current?.scrollTo({ top: viewport.current.scrollHeight });
  }, [log]);
  return (
    <Paper withBorder p="md">
      <Group justify="space-between" mb="xs">
        <Text fw={500} size="sm">
          Traffico seriale in tempo reale{' '}
          <Text span c="dimmed" size="xs">
            (→ inviato, ← ricevuto)
          </Text>
        </Text>
        <Button size="compact-xs" variant="subtle" color="gray" leftSection={<IconTrash size={12} />} onClick={onClear}>
          Pulisci
        </Button>
      </Group>
      <ScrollArea h={220} viewportRef={viewport} type="auto">
        {log.length === 0 && (
          <Text size="xs" c="dimmed">
            Nessun messaggio.
          </Text>
        )}
        <Stack gap={0} ff="monospace">
          {log.map((l) => (
            <Group key={l.id} gap="xs" wrap="nowrap" style={{ fontSize: 12 }}>
              <Text span size="xs" c="dimmed" w={64}>
                {l.at.slice(11)}
              </Text>
              <Text span size="xs" w={58} c="dimmed">
                {l.device === 'system' ? 'sistema' : l.device}
              </Text>
              <Text span size="xs" w={12} c={DIR[l.dir]?.color} fw={700}>
                {DIR[l.dir]?.label}
              </Text>
              {l.dir === 'tx' || l.dir === 'rx' ? (
                <Code fz={12}>{l.text}</Code>
              ) : (
                <Text span size="xs" c={l.dir === 'error' ? 'red' : undefined}>
                  {l.text}
                </Text>
              )}
            </Group>
          ))}
        </Stack>
      </ScrollArea>
    </Paper>
  );
}
