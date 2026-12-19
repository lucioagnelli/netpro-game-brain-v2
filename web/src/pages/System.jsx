import { useEffect, useState } from 'react';
import { Alert, Badge, Group, SimpleGrid, Stack, Table, Text, Title, Loader } from '@mantine/core';
import { IconServer, IconDeviceDesktop, IconRefresh, IconPower, IconAlertTriangle, IconInfoCircle } from '@tabler/icons-react';
import { api, useApi, useAction } from '../api.js';
import { Section, ConfirmButton } from '../components/ui.jsx';
import { fmtDateTime, fmtDuration } from '../format.js';

const KIOSK = { active: ['Attivo', 'teal'], activating: ['In avvio', 'yellow'], inactive: ['Fermo', 'red'], failed: ['In errore', 'red'] };

/** Riavvio di touchscreen, gestionale e Raspberry. */
export default function System() {
  const { data } = useApi(['system'], '/system', { refetchInterval: 10_000 });
  const [waiting, setWaiting] = useState(null); // gestionale o Raspberry in riavvio: si attende che torni
  const kiosk = useAction({ path: '/system/kiosk', invalidate: [['system']], success: 'Touchscreen riavviato' });
  const app = useAction({ path: '/system/app', onSuccess: () => setWaiting('app') });
  const reboot = useAction({ path: '/system/reboot', onSuccess: () => setWaiting('reboot') });

  if (waiting) return <Restarting what={waiting} />;
  if (!data) return null;
  const recent = data.last_play_at && Date.now() - new Date(data.last_play_at.replace(' ', 'T')).getTime() < 3 * 60_000;
  const k = KIOSK[data.kiosk] ?? [data.kiosk, 'gray'];

  return (
    <Stack>
      <Group gap="sm">
        <IconServer />
        <Title order={2}>Sistema</Title>
      </Group>
      {!data.managed && (
        <Alert color="gray" icon={<IconInfoCircle size={16} />}>
          Il gestionale non è avviato come servizio (ambiente di sviluppo): i riavvii sono disponibili solo sul Raspberry.
        </Alert>
      )}
      {data.machine_busy && (
        <Alert color="orange" icon={<IconAlertTriangle size={16} />}>
          Erogazione di un premio in corso: i riavvii sono bloccati finché non termina.
        </Alert>
      )}
      {recent && (
        <Alert color="yellow" icon={<IconAlertTriangle size={16} />}>
          Ultima giocata alle {data.last_play_at.slice(11, 16)}: verifica che nessun cliente stia giocando prima di riavviare.
        </Alert>
      )}
      <SimpleGrid cols={{ base: 1, md: 3 }}>
        <Section title="Touchscreen (gioco)" description="Riapre lo schermo di gioco. Utile se il touchscreen è bloccato o mostra una schermata sbagliata. Il gestionale resta attivo.">
          <Group justify="space-between">
            <Badge color={k[1]} variant="light" size="lg">
              {k[0]}
            </Badge>
            <ConfirmButton
              color="orange"
              variant="light"
              leftSection={<IconDeviceDesktop size={16} />}
              title="Riavviare il touchscreen?"
              message="Lo schermo di gioco si chiude e si riapre in circa 10 secondi. Una partita in corso viene interrotta."
              confirmLabel="Riavvia"
              disabled={!data.managed || data.machine_busy}
              loading={kiosk.isPending}
              onConfirm={() => kiosk.mutate()}
            >
              Riavvia touchscreen
            </ConfirmButton>
          </Group>
        </Section>
        <Section title="Gestionale" description="Riavvia il programma: gestionale, gioco e comunicazione con la macchina. La pagina si ricollega da sola.">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              Attivo da {fmtDuration(data.app_uptime_s)}
            </Text>
            <ConfirmButton
              color="orange"
              variant="light"
              leftSection={<IconRefresh size={16} />}
              title="Riavviare il gestionale?"
              message="Gestionale e gioco restano fermi per circa 15 secondi; il touchscreen mostra “fuori servizio” e poi riparte da solo."
              confirmLabel="Riavvia"
              disabled={!data.managed || data.machine_busy}
              loading={app.isPending}
              onConfirm={() => app.mutate()}
            >
              Riavvia gestionale
            </ConfirmButton>
          </Group>
        </Section>
        <Section title="Raspberry" description="Riavvia l'intero computer. Da usare se gli altri riavvii non bastano.">
          <Group justify="space-between">
            <Text size="sm" c="dimmed">
              Acceso da {fmtDuration(data.uptime_s)}
            </Text>
            <ConfirmButton
              color="red"
              variant="light"
              leftSection={<IconPower size={16} />}
              title="Riavviare il Raspberry?"
              message="Tutto si ferma per 1–2 minuti: gestionale, gioco e monitoraggio remoto. Al riavvio ripartono da soli."
              confirmLabel="Riavvia il Raspberry"
              disabled={!data.managed || data.machine_busy}
              loading={reboot.isPending}
              onConfirm={() => reboot.mutate()}
            >
              Riavvia Raspberry
            </ConfirmButton>
          </Group>
        </Section>
      </SimpleGrid>
      <Section title="Informazioni">
        <Table fz="sm" withRowBorders={false} verticalSpacing={4} maw={520}>
          <Table.Tbody>
            {[
              ['Nome del Raspberry', data.hostname],
              ['Versione', `${data.app?.version ?? '—'}${data.app?.commit ? ` (${data.app.commit})` : ''}`],
              ['Gestionale avviato il', fmtDateTime(data.app?.started_at)],
              ['Ultima giocata', fmtDateTime(data.last_play_at)],
            ].map(([a, b]) => (
              <Table.Tr key={a}>
                <Table.Td c="dimmed" w={200}>
                  {a}
                </Table.Td>
                <Table.Td>{b}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Section>
    </Stack>
  );
}

/** Attende che il gestionale torni raggiungibile, poi ricarica la pagina. */
function Restarting({ what }) {
  const [secs, setSecs] = useState(0);
  useEffect(() => {
    const started = Date.now();
    let seenDown = false;
    const t = setInterval(async () => {
      setSecs(Math.round((Date.now() - started) / 1000));
      try {
        await api('/health');
        // Si ricarica solo dopo che il server è stato giù almeno una volta (o dopo 20 s).
        if (seenDown || Date.now() - started > 20_000) window.location.reload();
      } catch {
        seenDown = true;
      }
    }, 2000);
    return () => clearInterval(t);
  }, []);
  return (
    <Stack align="center" mt="xl" gap="sm">
      <Loader />
      <Title order={3}>{what === 'reboot' ? 'Riavvio del Raspberry in corso…' : 'Riavvio del gestionale in corso…'}</Title>
      <Text c="dimmed" size="sm">
        {what === 'reboot' ? 'Di solito servono 1–2 minuti.' : 'Di solito servono 10–20 secondi.'} La pagina si ricarica da sola appena il gestionale risponde ({secs} s).
      </Text>
    </Stack>
  );
}
