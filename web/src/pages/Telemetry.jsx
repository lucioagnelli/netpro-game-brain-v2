import { useEffect, useState } from 'react';
import { Alert, Badge, Button, Group, NumberInput, PasswordInput, SimpleGrid, Stack, Switch, Table, Text, TextInput, Title } from '@mantine/core';
import { IconBroadcast, IconDeviceFloppy, IconRefresh, IconInfoCircle } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section, ConfirmButton } from '../components/ui.jsx';
import { fmtDateTime, fmtNum } from '../format.js';

const STATE = {
  off: { label: 'Disattivato', color: 'gray' },
  connecting: { label: 'Collegamento in corso', color: 'yellow' },
  connected: { label: 'Collegato', color: 'teal' },
  error: { label: 'Errore', color: 'red' },
};

export default function Telemetry() {
  const { data } = useApi(['telemetry'], '/telemetry', { refetchInterval: 10_000 });
  const [v, setV] = useState(null);
  const [dirty, setDirty] = useState(false);
  useEffect(() => {
    if (data && !dirty) setV({ ...data.config, password: '', sign_key: '', link: '' });
  }, [data, dirty]);
  const save = useAction({ method: 'PUT', path: '/telemetry', invalidate: [['telemetry']], success: 'Impostazioni salvate', onSuccess: () => setDirty(false) });
  const resync = useAction({ path: '/telemetry/resync', invalidate: [['telemetry']], success: 'Reinvio avviato' });
  if (!data || !v) return null;
  const set = (k) => (x) => {
    const val = x?.currentTarget ? (x.currentTarget.type === 'checkbox' ? x.currentTarget.checked : x.currentTarget.value) : x;
    setDirty(true);
    setV((s) => ({ ...s, [k]: val }));
  };
  const st = data.status;
  const state = STATE[st?.status] ?? STATE.off;

  return (
    <Stack>
      <Group gap="sm">
        <IconBroadcast />
        <Title order={2}>Monitoraggio remoto</Title>
      </Group>
      <Text c="dimmed" size="sm">
        La macchina invia al server di monitoraggio, via MQTT, lo stato periodico, le statistiche dei concorsi, tutte le giocate e il registro delle
        operazioni. Se la rete manca, giocate ed eventi vengono inviati appena torna.
      </Text>
      <SimpleGrid cols={{ base: 1, md: 2 }}>
        <Section title="Collegamento">
          <Stack>
            <Switch checked={v.enabled} onChange={set('enabled')} label="Invia i dati al monitoraggio remoto" />
            <TextInput
              label="Stringa di collegamento"
              description="Incollala dal monitoraggio (Nuova macchina o Rigenera chiave): compila da sola i campi sotto."
              placeholder="mqtts://utente:password@xxxx.s1.eu.hivemq.cloud:8883/?id=m-abc123&key=…"
              value={v.link}
              onChange={set('link')}
            />
            <TextInput label="Indirizzo del broker" placeholder="mqtts://xxxx.s1.eu.hivemq.cloud:8883" value={v.broker_url} onChange={set('broker_url')} disabled={!!v.link} />
            <SimpleGrid cols={2}>
              <TextInput label="Utente MQTT" value={v.username} onChange={set('username')} disabled={!!v.link} />
              <PasswordInput
                label="Password MQTT"
                placeholder={data.config.has_password ? 'invariata' : ''}
                value={v.password}
                onChange={set('password')}
                disabled={!!v.link}
              />
            </SimpleGrid>
            <SimpleGrid cols={2}>
              <TextInput label="Identificativo macchina" value={v.machine_id} onChange={set('machine_id')} disabled={!!v.link} />
              <PasswordInput
                label="Chiave di firma"
                description="I messaggi sono firmati: il monitoraggio scarta quelli senza la chiave giusta."
                placeholder={data.config.has_key ? 'invariata' : ''}
                value={v.sign_key}
                onChange={set('sign_key')}
                disabled={!!v.link}
              />
            </SimpleGrid>
            <SimpleGrid cols={2}>
              <NumberInput label="Stato ogni (secondi)" min={15} max={3600} value={v.status_interval_s} onChange={set('status_interval_s')} />
              <NumberInput label="Statistiche ogni (secondi)" min={60} max={86400} value={v.stats_interval_s} onChange={set('stats_interval_s')} />
            </SimpleGrid>
            <Text size="xs" c="dimmed">
              Le statistiche partono anche entro 10 secondi da ogni giocata e solo se sono cambiate, per consumare pochi dati sulla SIM.
            </Text>
            <Group justify="flex-end">
              {dirty && (
                <Button variant="default" onClick={() => setDirty(false)}>
                  Annulla
                </Button>
              )}
              <Button leftSection={<IconDeviceFloppy size={16} />} disabled={!dirty} loading={save.isPending} onClick={() => save.mutate({ body: v })}>
                Salva
              </Button>
            </Group>
          </Stack>
        </Section>
        <Section title="Stato">
          <Stack gap="sm">
            <Group gap="xs">
              <Badge color={state.color} size="lg" variant="light">
                {state.label}
              </Badge>
              {st?.machine_id && (
                <Text size="sm" c="dimmed">
                  {st.machine_id} → {st.broker_url}
                </Text>
              )}
            </Group>
            {st?.error && <Alert color="red">{st.error}</Alert>}
            <Table fz="sm" withRowBorders={false} verticalSpacing={4}>
              <Table.Tbody>
                <Row label="Collegato dal" value={fmtDateTime(st?.last?.connected)} />
                <Row label="Ultimo stato inviato" value={fmtDateTime(st?.last?.status)} />
                <Row label="Ultime statistiche" value={fmtDateTime(st?.last?.stats)} />
                <Row label="Ultime giocate inviate" value={fmtDateTime(st?.last?.plays)} />
                <Row label="Giocate da inviare" value={fmtNum(st?.pending?.plays)} />
                <Row label="Eventi da inviare" value={fmtNum(st?.pending?.events)} />
              </Table.Tbody>
            </Table>
            <Alert color="gray" icon={<IconInfoCircle size={16} />}>
              Cambiando identificativo o broker, la macchina reinvia da capo tutte le giocate e il registro operazioni.
            </Alert>
            <Group>
              <ConfirmButton
                variant="light"
                color="orange"
                leftSection={<IconRefresh size={16} />}
                title="Reinviare tutto?"
                message="Tutte le giocate e il registro operazioni vengono inviati di nuovo al monitoraggio (il server ignora i doppioni). Utile se il server di monitoraggio ha perso dei dati."
                confirmLabel="Reinvia"
                loading={resync.isPending}
                onConfirm={() => resync.mutate()}
              >
                Reinvia tutto
              </ConfirmButton>
            </Group>
          </Stack>
        </Section>
      </SimpleGrid>
    </Stack>
  );
}

function Row({ label, value }) {
  return (
    <Table.Tr>
      <Table.Td c="dimmed" w={190}>
        {label}
      </Table.Td>
      <Table.Td>{value}</Table.Td>
    </Table.Tr>
  );
}
