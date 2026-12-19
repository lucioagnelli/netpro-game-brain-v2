import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { Alert, Button, Checkbox, Group, List, Modal, Paper, PinInput, Stack, Table, Text, ThemeIcon } from '@mantine/core';
import { IconAlertTriangle, IconCalendarRepeat, IconRestore, IconTrash, IconShieldLock } from '@tabler/icons-react';
import { notifications } from '@mantine/notifications';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api.js';
import { Section } from './ui.jsx';
import { fmtDateTime, fmtNum } from '../format.js';

export const DANGER = {
  replan: {
    label: 'Ripianifica i premi non vinti',
    button: 'Ripianifica',
    icon: IconCalendarRepeat,
    color: 'orange',
    description: 'Per un concorso in corso: le giocate e i premi già vinti restano; i premi non ancora vinti vengono ridistribuiti da adesso alla fine del concorso, con le regole del piano.',
    effects: (i) => [
      `${fmtNum(i.moments_won)} premi già vinti e ${fmtNum(i.plays)} giocate restano invariati`,
      `${fmtNum(i.remaining_prizes)} premi ancora da vincere vengono ridistribuiti da adesso alla fine del concorso`,
      'I momenti vincenti non ancora vinti (anche quelli già passati) vengono sostituiti',
    ],
  },
  reset: {
    label: 'Azzera il concorso',
    button: 'Azzera',
    icon: IconRestore,
    color: 'red',
    description: 'Per concorsi di prova o demo: elimina tutte le giocate e il piano vincite. Il concorso torna modificabile (date, orari, premi) e il piano va generato di nuovo.',
    effects: (i, o) => [
      `${fmtNum(i.plays)} giocate eliminate (${fmtNum(i.wins)} vincite, ${fmtNum(i.delivered)} premi erogati)`,
      `Piano vincite eliminato (${fmtNum(i.moments)} momenti)`,
      o.free_codes ? `${fmtNum(i.codes_used)} codici usati tornano validi` : `I ${fmtNum(i.codes_used)} codici usati restano bruciati`,
      o.clear_loads
        ? `${fmtNum(i.loads)} carichi registrati eliminati: le piste risulteranno "da registrare" finché non registri il carico iniziale`
        : 'I carichi restano: i premi erogati nelle giocate eliminate risulteranno di nuovo nelle piste',
    ],
  },
  delete: {
    label: 'Elimina il concorso',
    button: 'Elimina',
    icon: IconTrash,
    color: 'red',
    description: 'Elimina il concorso con giocate, piano vincite, codici, premi, carichi e copertina.',
    effects: (i) => [
      `${fmtNum(i.plays)} giocate eliminate (${fmtNum(i.wins)} vincite, ${fmtNum(i.delivered)} premi erogati)`,
      `${fmtNum(i.codes)} codici eliminati (${fmtNum(i.codes_used)} usati): non saranno più validi`,
      `Piano vincite (${fmtNum(i.moments)} momenti), premi, carichi e copertina eliminati`,
    ],
  },
};

/** Sezione "Operazioni straordinarie" del concorso. */
export function DangerZone({ contest }) {
  const [action, setAction] = useState(null);
  const items = [
    ['replan', contest.plan_generated_at && contest.status !== 'ended'],
    ['reset', true],
    ['delete', true],
  ];
  return (
    <Section title="Operazioni straordinarie" description="Possibili anche a concorso iniziato. Ogni operazione va confermata con un codice di controllo e prima viene salvata una copia di sicurezza del database.">
      <Stack gap="sm">
        {items.map(([key, enabled]) => {
          const d = DANGER[key];
          return (
            <Group key={key} justify="space-between" wrap="nowrap" align="flex-start">
              <Group gap="sm" wrap="nowrap" align="flex-start">
                <ThemeIcon color={d.color} variant="light">
                  <d.icon size={16} />
                </ThemeIcon>
                <div>
                  <Text fw={600}>{d.label}</Text>
                  <Text size="xs" c="dimmed">
                    {d.description}
                  </Text>
                </div>
              </Group>
              <Button size="xs" variant="light" color={d.color} disabled={!enabled} onClick={() => setAction(key)} style={{ flexShrink: 0 }}>
                {d.button}
              </Button>
            </Group>
          );
        })}
      </Stack>
      <DangerModal contest={contest} action={action} onClose={() => setAction(null)} />
    </Section>
  );
}

/** Finestra in due passi: riepilogo e opzioni → codice di controllo da trascrivere. */
export function DangerModal({ contest, action, onClose }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [freeCodes, setFreeCodes] = useState(true);
  const [clearLoads, setClearLoads] = useState(true);
  const [ch, setCh] = useState(null);
  const [typed, setTyped] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [left, setLeft] = useState(0);
  const d = action ? DANGER[action] : null;
  const id = String(contest.id);

  useEffect(() => {
    setCh(null);
    setTyped('');
    setError(null);
    setFreeCodes(true);
    setClearLoads(true);
  }, [action]);
  useEffect(() => {
    if (!ch) return undefined;
    const end = Date.now() + ch.expires_in_s * 1000;
    const t = setInterval(() => setLeft(Math.max(0, Math.round((end - Date.now()) / 1000))), 500);
    setLeft(ch.expires_in_s);
    return () => clearInterval(t);
  }, [ch]);

  const request = async () => {
    setBusy(true);
    setError(null);
    try {
      setCh(await api(`/contests/${id}/danger/${action}/challenge`, { method: 'POST', body: { free_codes: freeCodes, clear_loads: clearLoads } }));
      setTyped('');
    } catch (e) {
      setError(e.message);
    } finally {
      setBusy(false);
    }
  };
  const confirm = async () => {
    setBusy(true);
    setError(null);
    try {
      const r = await api(`/contests/${id}/danger/${action}/confirm`, { method: 'POST', body: { code: typed } });
      notifications.show({ color: 'teal', title: d.label, message: `${r.message}.${r.backup ? ` Copia di sicurezza: ${r.backup}` : ''}`, autoClose: 12000 });
      onClose();
      if (action === 'delete') {
        qc.removeQueries({ queryKey: ['contest', id] });
        navigate('/concorsi');
      }
      await qc.invalidateQueries();
    } catch (e) {
      setError(e.message);
      if (['CHALLENGE_EXPIRED', 'CHANGED'].includes(e.body?.code)) setCh(null);
      setTyped('');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal opened={!!action} onClose={onClose} title={d && <Text fw={700}>{d.label}</Text>} size="lg" centered closeOnClickOutside={false}>
      {d && (
        <Stack>
          <Text size="sm">
            Concorso <b>{contest.name}</b> ({contest.code})
          </Text>
          <Text size="sm" c="dimmed">
            {d.description}
          </Text>
          {action === 'reset' && !ch && (
            <Stack gap="xs">
              <Checkbox label="I codici già usati tornano validi (consigliato per le demo)" checked={freeCodes} onChange={(e) => setFreeCodes(e.currentTarget.checked)} />
              <Checkbox
                label="Elimina anche i carichi registrati: le scorte delle piste andranno registrate di nuovo con un carico iniziale"
                checked={clearLoads}
                onChange={(e) => setClearLoads(e.currentTarget.checked)}
              />
            </Stack>
          )}
          {error && (
            <Alert color="red" icon={<IconAlertTriangle size={16} />}>
              {error}
            </Alert>
          )}
          {!ch ? (
            <Group justify="flex-end">
              <Button variant="default" onClick={onClose}>
                Annulla
              </Button>
              <Button color={d.color} leftSection={<IconShieldLock size={16} />} loading={busy} onClick={request}>
                Continua
              </Button>
            </Group>
          ) : (
            <>
              <Alert color={d.color} variant="light" icon={<IconAlertTriangle size={18} />} title="Cosa succederà">
                <List size="sm" spacing={2}>
                  {d.effects(ch.impact, ch.options).map((t) => (
                    <List.Item key={t}>{t}</List.Item>
                  ))}
                </List>
                {ch.impact.last_play_at && (
                  <Text size="xs" mt={6} c="dimmed">
                    Ultima giocata: {fmtDateTime(ch.impact.last_play_at)}
                  </Text>
                )}
              </Alert>
              <Table fz="sm" withTableBorder>
                <Table.Tbody>
                  <Table.Tr>
                    <Table.Td>Stato</Table.Td>
                    <Table.Td>{ch.impact.started ? (ch.impact.ended ? 'concluso' : 'iniziato') : 'non ancora iniziato'}</Table.Td>
                    <Table.Td>Giocate</Table.Td>
                    <Table.Td>{fmtNum(ch.impact.plays)}</Table.Td>
                  </Table.Tr>
                  <Table.Tr>
                    <Table.Td>Premi vinti</Table.Td>
                    <Table.Td>
                      {fmtNum(ch.impact.moments_won)} / {fmtNum(ch.impact.contest.total_prizes)}
                    </Table.Td>
                    <Table.Td>Codici usati</Table.Td>
                    <Table.Td>
                      {fmtNum(ch.impact.codes_used)} / {fmtNum(ch.impact.codes)}
                    </Table.Td>
                  </Table.Tr>
                </Table.Tbody>
              </Table>
              <Paper withBorder p="md" radius="md" bg="var(--mantine-color-gray-0)">
                <Stack gap="xs" align="center">
                  <Text size="sm">Per confermare, scrivi il codice di controllo:</Text>
                  <Text ff="monospace" fw={800} fz={34} lts={8} c={d.color === 'red' ? 'red.8' : 'orange.8'} style={{ userSelect: 'none' }}>
                    {ch.code}
                  </Text>
                  <PinInput length={6} type={/^[A-Za-z0-9]*$/} inputMode="text" size="lg" value={typed} onChange={(v) => setTyped(v.toUpperCase())} oneTimeCode={false} autoFocus />
                  <Text size="xs" c="dimmed">
                    Valido ancora {Math.floor(left / 60)}:{String(left % 60).padStart(2, '0')} · una sola volta · massimo 3 tentativi
                  </Text>
                </Stack>
              </Paper>
              <Group justify="flex-end">
                <Button variant="default" onClick={onClose}>
                  Annulla
                </Button>
                <Button color={d.color} leftSection={<d.icon size={16} />} disabled={typed.length !== 6 || left === 0} loading={busy} onClick={confirm}>
                  {d.label}
                </Button>
              </Group>
            </>
          )}
        </Stack>
      )}
    </Modal>
  );
}
