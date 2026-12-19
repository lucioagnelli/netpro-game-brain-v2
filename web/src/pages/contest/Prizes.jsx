import { useState } from 'react';
import { useParams, Link } from 'react-router';
import { Alert, Anchor, Badge, Button, ColorSwatch, Group, Modal, NumberInput, Paper, SegmentedControl, Select, SimpleGrid, Stack, Table, Text, TextInput, ActionIcon, Tooltip } from '@mantine/core';
import { IconGift, IconPlus, IconPencil, IconTrash, IconInfoCircle, IconLock, IconAlertTriangle, IconSelectAll, IconX, IconBox } from '@tabler/icons-react';
import { useApi, useAction } from '../../api.js';
import { Section, StatCard, ConfirmButton } from '../../components/ui.jsx';
import SlotGrid from '../../components/SlotGrid.jsx';
import { fmtNum } from '../../format.js';

const COLORS = ['blue', 'orange', 'grape', 'teal', 'pink', 'lime', 'cyan', 'red', 'violet', 'yellow', 'indigo', 'green'];
const swatch = (c) => `var(--mantine-color-${c}-6)`;

export default function Prizes({ contest }) {
  const { id } = useParams();
  const { data } = useApi(['contest', id, 'prizes'], `/contests/${id}/prizes`);
  const { data: machine } = useApi(['machine'], '/machine');
  const inv = [['contest', id], ['contests'], ['dashboard']];
  const setMode = useAction({ method: 'PUT', path: `/contests/${id}/prizes/mode`, invalidate: inv, success: 'Modalità premi aggiornata' });
  if (!data || !machine) return null;

  return (
    <Stack>
      {data.locked && (
        <Alert color="gray" icon={<IconLock size={16} />}>
          Piano vincite generato: modalità, tipi di premio e quantità sono bloccati. Puoi correggere i nomi e cambiare le piste di un premio (per esempio se una pista si guasta).
        </Alert>
      )}
      <Section title="Modalità premi">
        <SegmentedControl
          value={data.mode}
          disabled={data.locked || setMode.isPending}
          onChange={(mode) => setMode.mutate({ body: { mode } })}
          data={[
            { value: 'single', label: 'Premio unico (contenitore a sorpresa)' },
            { value: 'multi', label: 'Premi diversi per pista' },
          ]}
        />
        <Text size="sm" c="dimmed" mt="xs">
          {data.mode === 'single'
            ? 'Un solo premio per tutte le piste attive: se il giocatore vince la macchina eroga un contenitore e lo schermo dice "Congratulazioni, hai vinto."'
            : 'Ogni tipo di premio ha le sue piste (una pista contiene un solo tipo). Lo schermo annuncia "CONGRATULAZIONI – HAI VINTO" con il nome del premio.'}
        </Text>
      </Section>
      {data.mode === 'single' ? <Single contest={contest} machine={machine} /> : <Multi id={id} data={data} machine={machine} inv={inv} />}
    </Stack>
  );
}

function Single({ contest, machine }) {
  const s = machine.summary;
  return (
    <SimpleGrid cols={{ base: 1, sm: 3 }}>
      <StatCard label="Premi del concorso" value={fmtNum(contest.total_prizes)} hint="modificabile nei dati del concorso (Riepilogo)" icon={IconGift} />
      <StatCard label="Piste attive" value={fmtNum(s.enabled)} hint="erogano tutte lo stesso premio" />
      <StatCard label="Capienza" value={fmtNum(s.capacity)} hint={<Anchor component={Link} to="/macchina" size="xs">configura le piste nella pagina Macchina</Anchor>} color="indigo" icon={IconBox} />
    </SimpleGrid>
  );
}

function Multi({ id, data, machine, inv }) {
  const [selected, setSelected] = useState(new Set());
  const [edit, setEdit] = useState(null); // premio in modifica, {} per nuovo
  const assign = useAction({
    method: 'PUT',
    path: `/contests/${id}/prizes/slots`,
    invalidate: inv,
    success: (r, v) => (v.body.prizeId ? `${v.body.slotIds.length} piste assegnate` : `${v.body.slotIds.length} piste liberate`),
    onSuccess: () => setSelected(new Set()),
  });
  const del = useAction({ method: 'DELETE', invalidate: inv, success: 'Premio eliminato' });
  const byId = new Map(data.prizes.map((p) => [p.id, p]));
  const prizeOf = (slot) => byId.get(data.slot_prize[slot.id]);
  const sel = machine.slots.filter((s) => selected.has(s.id));
  const totalCapacity = data.prizes.reduce((a, p) => a + p.capacity, 0);

  return (
    <>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Premi del concorso" value={fmtNum(data.total)} hint={`${data.prizes.length} tipi di premio`} icon={IconGift} />
        <StatCard label="Capienza delle piste assegnate" value={fmtNum(totalCapacity)} hint="la differenza si copre con i refill" color="indigo" icon={IconBox} />
        <StatCard label="Piste attive libere" value={fmtNum(data.free_slots.length)} hint={data.free_slots.length ? 'non erogano nulla' : 'tutte assegnate'} color={data.free_slots.length ? 'yellow' : 'teal'} />
        <StatCard label="Stato" value={data.problems.length ? 'Da completare' : 'Pronto'} color={data.problems.length ? 'red' : 'teal'} hint={data.problems.length ? `${data.problems.length} problemi` : 'si può generare il piano'} />
      </SimpleGrid>

      {data.problems.length > 0 && (
        <Alert color="red" icon={<IconAlertTriangle size={16} />} title="Prima di generare il piano">
          {data.problems.map((p) => (
            <div key={p}>{p}</div>
          ))}
        </Alert>
      )}

      <Section
        title="Tipi di premio"
        right={
          !data.locked && (
            <Button size="xs" leftSection={<IconPlus size={14} />} onClick={() => setEdit({})}>
              Aggiungi premio
            </Button>
          )
        }
      >
        {data.prizes.length === 0 ? (
          <Text c="dimmed" size="sm">
            Nessun premio. Aggiungi i tipi di premio, poi assegna a ognuno le sue piste nella vista della macchina qui sotto.
          </Text>
        ) : (
          <Table verticalSpacing="xs">
            <Table.Thead>
              <Table.Tr>
                <Table.Th>Premio</Table.Th>
                <Table.Th ta="right">Pezzi</Table.Th>
                <Table.Th>Piste</Table.Th>
                <Table.Th ta="right">Capienza</Table.Th>
                <Table.Th ta="right">Refill minimi</Table.Th>
                {data.locked && <Table.Th ta="right">Vinti</Table.Th>}
                <Table.Th />
              </Table.Tr>
            </Table.Thead>
            <Table.Tbody>
              {data.prizes.map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td>
                    <Group gap="xs" wrap="nowrap">
                      <ColorSwatch color={swatch(p.color)} size={16} />
                      <Text fw={600}>{p.name}</Text>
                      {p.problems.map((x) => (
                        <Badge key={x} color="red" variant="light" size="sm">
                          {x}
                        </Badge>
                      ))}
                    </Group>
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(p.quantity)}</Table.Td>
                  <Table.Td>
                    <Text size="sm" className="mono" lineClamp={2}>
                      {p.enabled_slots} {p.enabled_slots === 1 ? 'pista' : 'piste'}
                      {p.slot_codes.length ? ` · ${p.slot_codes.join(' ')}` : ''}
                    </Text>
                  </Table.Td>
                  <Table.Td ta="right">{fmtNum(p.capacity)}</Table.Td>
                  <Table.Td ta="right">{p.capacity > 0 ? fmtNum(Math.max(0, Math.ceil(p.quantity / p.capacity) - 1)) : '—'}</Table.Td>
                  {data.locked && <Table.Td ta="right">{fmtNum(p.won)}</Table.Td>}
                  <Table.Td>
                    <Group gap={4} justify="flex-end" wrap="nowrap">
                      <Tooltip label="Modifica">
                        <ActionIcon variant="subtle" onClick={() => setEdit(p)}>
                          <IconPencil size={16} />
                        </ActionIcon>
                      </Tooltip>
                      {!data.locked && (
                        <ConfirmButton
                          size="compact-sm"
                          variant="subtle"
                          color="red"
                          title={`Eliminare il premio "${p.name}"?`}
                          message="Le sue piste tornano libere."
                          confirmLabel="Elimina"
                          onConfirm={() => del.mutate({ path: `/contests/${id}/prizes/${p.id}` })}
                        >
                          <IconTrash size={16} />
                        </ConfirmButton>
                      )}
                    </Group>
                  </Table.Td>
                </Table.Tr>
              ))}
            </Table.Tbody>
          </Table>
        )}
      </Section>

      <Section
        title="Piste dei premi"
        description="Seleziona le piste (clic, trascinamento, oppure R1, R2… e il numero di colonna per file intere), poi assegnale a un premio. Ogni pista contiene un solo tipo di premio."
      >
        <Group gap="xs" mb="sm">
          <Button size="xs" variant="light" leftSection={<IconSelectAll size={14} />} onClick={() => setSelected(new Set(machine.slots.filter((s) => s.enabled).map((s) => s.id)))}>
            Tutte le attive
          </Button>
          <Button size="xs" variant="light" onClick={() => setSelected(new Set(machine.slots.filter((s) => s.enabled && !data.slot_prize[s.id]).map((s) => s.id)))}>
            Libere
          </Button>
          {data.prizes.map((p) => (
            <Button
              key={p.id}
              size="xs"
              variant="subtle"
              color={p.color}
              onClick={() => setSelected(new Set(machine.slots.filter((s) => data.slot_prize[s.id] === p.id).map((s) => s.id)))}
            >
              {p.name}
            </Button>
          ))}
          <Button size="xs" variant="subtle" color="gray" leftSection={<IconX size={14} />} onClick={() => setSelected(new Set())} disabled={selected.size === 0}>
            Deseleziona
          </Button>
        </Group>
        <SimpleGrid cols={{ base: 1, lg: 3 }} spacing="md">
          <div style={{ gridColumn: 'span 2' }}>
            <SlotGrid
              machine={machine}
              selected={selected}
              setSelected={setSelected}
              decorate={(s) => {
                const p = prizeOf(s);
                if (!p) return {};
                return {
                  style: { background: `var(--mantine-color-${p.color}-1)`, borderColor: `var(--mantine-color-${p.color}-5)` },
                  extra: (
                    <div className="vend-prize" style={{ color: `var(--mantine-color-${p.color}-9)` }}>
                      {p.name}
                    </div>
                  ),
                };
              }}
            />
          </div>
          <Paper withBorder p="md" radius="md">
            {sel.length === 0 ? (
              <Alert color="gray" icon={<IconInfoCircle size={16} />}>
                Seleziona una o più piste per assegnarle a un premio.
              </Alert>
            ) : (
              <Stack gap="sm">
                <Group justify="space-between">
                  <Text fw={700}>{sel.length === 1 ? `Pista ${sel[0].code}` : `${sel.length} piste selezionate`}</Text>
                  <Badge variant="light">{fmtNum(sel.filter((s) => s.enabled).reduce((a, s) => a + s.capacity, 0))} pezzi</Badge>
                </Group>
                <Text size="xs" c="dimmed" lineClamp={3}>
                  {sel.map((s) => s.code).join(', ')}
                </Text>
                {sel.some((s) => !s.enabled) && (
                  <Text size="xs" c="orange">
                    Alcune piste sono disattivate: si possono assegnare ma non erogano finché non le attivi nella pagina Macchina.
                  </Text>
                )}
                {data.prizes.length === 0 && (
                  <Text size="sm" c="dimmed">
                    Aggiungi prima un tipo di premio.
                  </Text>
                )}
                {data.prizes.map((p) => (
                  <Button
                    key={p.id}
                    color={p.color}
                    variant="light"
                    justify="space-between"
                    loading={assign.isPending}
                    onClick={() => assign.mutate({ body: { prizeId: p.id, slotIds: sel.map((s) => s.id) } })}
                    rightSection={<ColorSwatch color={swatch(p.color)} size={14} />}
                  >
                    Assegna a {p.name}
                  </Button>
                ))}
                <Button
                  variant="subtle"
                  color="gray"
                  disabled={sel.every((s) => !data.slot_prize[s.id])}
                  onClick={() => assign.mutate({ body: { prizeId: null, slotIds: sel.map((s) => s.id) } })}
                >
                  Libera le piste
                </Button>
              </Stack>
            )}
          </Paper>
        </SimpleGrid>
      </Section>
      {edit && <PrizeModal id={id} prize={edit} locked={data.locked} inv={inv} usedColors={data.prizes.map((p) => p.color)} onClose={() => setEdit(null)} />}
    </>
  );
}

function PrizeModal({ id, prize, locked, inv, usedColors, onClose }) {
  const isNew = !prize.id;
  const [name, setName] = useState(prize.name ?? '');
  const [quantity, setQuantity] = useState(prize.quantity ?? 100);
  const [color, setColor] = useState(prize.color ?? COLORS.find((c) => !usedColors.includes(c)) ?? 'blue');
  const save = useAction({
    method: isNew ? 'POST' : 'PUT',
    path: isNew ? `/contests/${id}/prizes` : `/contests/${id}/prizes/${prize.id}`,
    invalidate: inv,
    success: isNew ? 'Premio aggiunto' : 'Premio aggiornato',
    onSuccess: onClose,
  });
  return (
    <Modal opened onClose={onClose} title={isNew ? 'Nuovo premio' : `Modifica "${prize.name}"`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ body: { name, quantity: Number(quantity), color } });
        }}
      >
        <Stack>
          <TextInput label="Nome del premio" description="Mostrato al vincitore sul touchscreen" value={name} onChange={(e) => setName(e.currentTarget.value)} maxLength={60} required data-autofocus />
          <NumberInput
            label="Pezzi nel concorso"
            description={locked ? 'Bloccato: il piano vincite è già generato' : 'Può superare la capienza delle sue piste: la differenza si copre con i refill'}
            value={quantity}
            onChange={setQuantity}
            min={0}
            max={1000000}
            allowDecimal={false}
            thousandSeparator="."
            decimalSeparator=","
            disabled={locked}
          />
          <Select
            label="Colore nella vista della macchina"
            value={color}
            onChange={(v) => v && setColor(v)}
            data={COLORS}
            allowDeselect={false}
            leftSection={<ColorSwatch color={swatch(color)} size={14} />}
            renderOption={({ option }) => (
              <Group gap="xs">
                <ColorSwatch color={swatch(option.value)} size={14} />
                {option.value}
              </Group>
            )}
          />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Annulla
            </Button>
            <Button type="submit" loading={save.isPending}>
              Salva
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
