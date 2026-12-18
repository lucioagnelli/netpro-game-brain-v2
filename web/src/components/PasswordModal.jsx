import { useState } from 'react';
import { Modal, PasswordInput, Button, Stack } from '@mantine/core';
import { useAction } from '../api.js';

export default function PasswordModal({ opened, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const save = useAction({
    path: '/auth/password',
    success: 'Password aggiornata',
    onSuccess: () => {
      setCurrent('');
      setNext('');
      setAgain('');
      onClose();
    },
  });
  const mismatch = again && next !== again;
  return (
    <Modal opened={opened} onClose={onClose} title="Cambia password">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          save.mutate({ body: { current, next } });
        }}
      >
        <Stack>
          <PasswordInput label="Password attuale" value={current} onChange={(e) => setCurrent(e.currentTarget.value)} required />
          <PasswordInput label="Nuova password" description="Almeno 8 caratteri" value={next} onChange={(e) => setNext(e.currentTarget.value)} required />
          <PasswordInput label="Ripeti nuova password" value={again} onChange={(e) => setAgain(e.currentTarget.value)} error={mismatch && 'Le password non coincidono'} required />
          <Button type="submit" loading={save.isPending} disabled={!next || next !== again}>
            Salva
          </Button>
        </Stack>
      </form>
    </Modal>
  );
}
