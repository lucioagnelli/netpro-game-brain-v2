import { useState } from 'react';
import { Title, Stack, Table, Badge, Button, Group, TextInput, PasswordInput, Select, ActionIcon, Modal, Text, Alert } from '@mantine/core';
import { IconPlus, IconTrash, IconKey } from '@tabler/icons-react';
import { useApi, useAction } from '../api.js';
import { Section, ConfirmModal } from '../components/ui.jsx';
import { useMe } from '../components/Maintenance.jsx';
import { fmtDateTime } from '../format.js';

const ROLE_DATA = [
  { value: 'admin', label: 'Amministratore' },
  { value: 'operator', label: 'Operatore' },
];

/** Utenti del gestionale e ruoli (solo amministratori). */
export default function Users() {
  const me = useMe();
  const { data, error } = useApi(['users'], '/users', { enabled: me?.role === 'admin' });
  const [add, setAdd] = useState(false);
  const [pwd, setPwd] = useState(null);
  const [del, setDel] = useState(null);
  const inv = [['users'], ['me']];
  const update = useAction({ method: 'PUT', invalidate: inv, success: 'Utente aggiornato' });
  const remove = useAction({ method: 'DELETE', invalidate: inv, success: 'Utente eliminato' });
  if (me?.role !== 'admin') return <Alert color="gray">Pagina riservata agli amministratori.</Alert>;
  if (error) return <Alert color="red">{error.message}</Alert>;
  if (!data) return null;
  return (
    <Stack>
      <Title order={2}>Utenti</Title>
      <Section
        title="Utenti del gestionale"
        description="Gli amministratori possono anche attivare la modalità manutenzione e gestire gli utenti; gli operatori usano tutte le altre funzioni."
        right={
          <Button leftSection={<IconPlus size={16} />} onClick={() => setAdd(true)}>
            Nuovo utente
          </Button>
        }
      >
        <Table verticalSpacing="xs">
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Utente</Table.Th>
              <Table.Th>Ruolo</Table.Th>
              <Table.Th>Creato il</Table.Th>
              <Table.Th />
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {data.users.map((u) => (
              <Table.Tr key={u.id}>
                <Table.Td>
                  {u.username}{' '}
                  {u.id === me.id && (
                    <Badge variant="light" size="xs">
                      tu
                    </Badge>
                  )}
                </Table.Td>
                <Table.Td>
                  <Select size="xs" w={170} value={u.role} data={ROLE_DATA} allowDeselect={false} onChange={(role) => update.mutate({ path: `/users/${u.id}`, body: { role } })} />
                </Table.Td>
                <Table.Td c="dimmed">{fmtDateTime(u.created_at)}</Table.Td>
                <Table.Td>
                  <Group gap={4} justify="flex-end">
                    <ActionIcon variant="subtle" onClick={() => setPwd(u)} aria-label="Reimposta password">
                      <IconKey size={16} />
                    </ActionIcon>
                    {u.id !== me.id && (
                      <ActionIcon variant="subtle" color="red" onClick={() => setDel(u)} aria-label="Elimina">
                        <IconTrash size={16} />
                      </ActionIcon>
                    )}
                  </Group>
                </Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Section>
      <AddUser opened={add} onClose={() => setAdd(false)} />
      <ResetPassword user={pwd} onClose={() => setPwd(null)} />
      <ConfirmModal
        opened={!!del}
        onClose={() => setDel(null)}
        title="Eliminare l'utente?"
        message={del ? `L'utente «${del.username}» non potrà più accedere al gestionale.` : ''}
        confirmLabel="Elimina"
        onConfirm={() => remove.mutate({ path: `/users/${del.id}` })}
      />
    </Stack>
  );
}

function AddUser({ opened, onClose }) {
  const [v, setV] = useState({ username: '', password: '', role: 'operator' });
  const create = useAction({
    path: '/users',
    invalidate: [['users']],
    success: (u) => `Utente «${u.username}» creato`,
    onSuccess: () => {
      setV({ username: '', password: '', role: 'operator' });
      onClose();
    },
  });
  return (
    <Modal opened={opened} onClose={onClose} title="Nuovo utente">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          create.mutate({ body: v });
        }}
      >
        <Stack>
          <TextInput label="Nome utente" value={v.username} onChange={(e) => setV({ ...v, username: e.currentTarget.value })} required data-autofocus />
          <PasswordInput label="Password (almeno 8 caratteri)" value={v.password} onChange={(e) => setV({ ...v, password: e.currentTarget.value })} required />
          <Select label="Ruolo" value={v.role} data={ROLE_DATA} allowDeselect={false} onChange={(role) => setV({ ...v, role })} />
          <Group justify="flex-end">
            <Button variant="default" onClick={onClose}>
              Annulla
            </Button>
            <Button type="submit" loading={create.isPending}>
              Crea
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}

function ResetPassword({ user, onClose }) {
  const [password, setPassword] = useState('');
  const save = useAction({
    method: 'PUT',
    success: 'Password reimpostata',
    onSuccess: () => {
      setPassword('');
      onClose();
    },
  });
  return (
    <Modal opened={!!user} onClose={onClose} title={`Nuova password per «${user?.username ?? ''}»`}>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ path: `/users/${user.id}`, body: { password } });
        }}
      >
        <Stack>
          <PasswordInput label="Nuova password (almeno 8 caratteri)" value={password} onChange={(e) => setPassword(e.currentTarget.value)} required data-autofocus />
          <Text size="xs" c="dimmed">
            Comunica la nuova password all'utente: potrà cambiarla dal suo menu.
          </Text>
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
