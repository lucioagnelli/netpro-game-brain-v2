import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Paper, TextInput, PasswordInput, Button, Title, Text, Center, Stack, Alert } from '@mantine/core';
import { IconLock } from '@tabler/icons-react';
import { api } from '../api.js';

export default function Login() {
  const qc = useQueryClient();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true);
    setError('');
    try {
      const { user } = await api('/auth/login', { method: 'POST', body: { username, password } });
      qc.setQueryData(['me'], { user });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  };

  return (
    <Center h="100vh" bg="gray.1">
      <Paper withBorder shadow="md" p="xl" w={380} radius="lg">
        <form onSubmit={submit}>
          <Stack>
            <div>
              <Title order={3}>
                NetworkPro <Text span c="indigo" inherit>Game Brain</Text>
              </Title>
              <Text c="dimmed" size="sm">
                Gestione concorsi a premi
              </Text>
            </div>
            {error && (
              <Alert color="red" icon={<IconLock size={16} />}>
                {error}
              </Alert>
            )}
            <TextInput label="Utente" value={username} onChange={(e) => setUsername(e.currentTarget.value)} autoFocus autoComplete="username" required />
            <PasswordInput label="Password" value={password} onChange={(e) => setPassword(e.currentTarget.value)} autoComplete="current-password" required />
            <Button type="submit" loading={busy} fullWidth>
              Accedi
            </Button>
          </Stack>
        </form>
      </Paper>
    </Center>
  );
}
