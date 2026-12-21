import { Alert, Button, Group, Text } from '@mantine/core';
import { Link } from 'react-router';
import { IconFlask } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';

/** Avviso sempre visibile quando il touchscreen è in modalità prova (i clienti non possono giocare). */
export default function TestModeBanner() {
  const { data: tm } = useApi(['test-mode'], '/test-mode', { refetchInterval: 30_000 });
  const stop = useAction({ method: 'DELETE', path: '/test-mode', invalidate: [['test-mode'], ['contest']], success: 'Modalità prova terminata' });
  if (!tm?.active) return null;
  return (
    <Alert color="orange" variant="filled" icon={<IconFlask size={18} />} mb="md">
      <Group justify="space-between" gap="xs">
        <Text size="sm">
          <b>Modalità prova attiva</b> fino alle {tm.until.slice(11, 16)} su «{tm.contest_name}»:{' '}
          {tm.use_codes === false
            ? `ogni tocco sul touchscreen è una giocata di prova (${(tm.outcome_text ?? '').toLowerCase()})`
            : 'il touchscreen accetta solo codici di servizio'}
          .
        </Text>
        <Group gap="xs">
          <Button size="compact-sm" variant="white" color="orange" component={Link} to={`/concorsi/${tm.contest_id}/prove`}>
            Apri le prove
          </Button>
          <Button size="compact-sm" variant="white" color="dark" loading={stop.isPending} onClick={() => stop.mutate()}>
            Termina
          </Button>
        </Group>
      </Group>
    </Alert>
  );
}
