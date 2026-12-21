import { useEffect, useState } from 'react';
import { Routes, Route, Navigate, NavLink as RouterLink, useLocation } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { AppShell, Burger, Group, NavLink, Text, Menu, UnstyledButton, Avatar, Tooltip, Center, Loader, Badge } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks';
import { IconGauge, IconTrophy, IconDeviceDesktop, IconLogout, IconKey, IconChevronDown, IconBroadcast, IconServer, IconUsers, IconBook } from '@tabler/icons-react';
import { api, useApi } from './api.js';
import { useLive } from './live.js';
import Login from './pages/Login.jsx';
import Dashboard from './pages/Dashboard.jsx';
import Contests from './pages/Contests.jsx';
import ContestPage from './pages/ContestPage.jsx';
import Machine from './pages/Machine.jsx';
import Telemetry from './pages/Telemetry.jsx';
import System from './pages/System.jsx';
import PasswordModal from './components/PasswordModal.jsx';
import TestModeBanner from './components/TestModeBanner.jsx';
import Users from './pages/Users.jsx';
import { MaintenanceBanner } from './components/Maintenance.jsx';

const NAV = [
  { to: '/', label: 'Dashboard', icon: IconGauge, end: true },
  { to: '/concorsi', label: 'Concorsi', icon: IconTrophy },
  { to: '/macchina', label: 'Macchina', icon: IconDeviceDesktop },
  { to: '/monitoraggio', label: 'Monitoraggio remoto', icon: IconBroadcast },
  { to: '/sistema', label: 'Sistema', icon: IconServer },
  { to: '/utenti', label: 'Utenti', icon: IconUsers, admin: true },
];

export default function App() {
  const qc = useQueryClient();
  const me = useApi(['me'], '/auth/me', { staleTime: Infinity, placeholderData: undefined });
  const user = me.data?.user;

  useEffect(() => {
    const onLogout = () => qc.setQueryData(['me'], { user: null });
    window.addEventListener('npgb:logout', onLogout);
    return () => window.removeEventListener('npgb:logout', onLogout);
  }, [qc]);

  if (me.isPending) {
    return (
      <Center h="100vh">
        <Loader />
      </Center>
    );
  }
  if (!user) return <Login />;
  return <Shell user={user} />;
}

function Shell({ user }) {
  const qc = useQueryClient();
  const [opened, { toggle, close }] = useDisclosure();
  const [pwd, setPwd] = useState(false);
  const live = useLive(true);
  const location = useLocation();
  const machine = useApi(['machine'], '/machine');

  useEffect(close, [location.pathname, close]);

  // Dopo l'uscita la pagina viene ricaricata: mostra il login e chiude aggiornamenti e dati della sessione.
  const logout = async () => {
    try {
      await api('/auth/logout', { method: 'POST' });
    } finally {
      qc.clear();
      window.location.replace('/');
    }
  };

  return (
    <AppShell header={{ height: 56 }} navbar={{ width: 220, breakpoint: 'sm', collapsed: { mobile: !opened } }} padding="md">
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between">
          <Group gap="sm">
            <Burger opened={opened} onClick={toggle} hiddenFrom="sm" size="sm" />
            <Text fw={800} size="lg">
              NetworkPro{' '}
              <Text span c="indigo" inherit>
                Game Brain
              </Text>
            </Text>
            {machine.data && (
              <Badge variant="light" color="gray" visibleFrom="sm">
                {machine.data.name}
                {machine.data.serial_number ? ` · ${machine.data.serial_number}` : ''}
              </Badge>
            )}
          </Group>
          <Group gap="md">
            <Tooltip label={live ? 'Aggiornamenti in tempo reale attivi' : 'Connessione in tempo reale assente: riconnessione in corso'}>
              <Group gap={6}>
                <span className={`live-dot ${live ? 'on' : 'off'}`} />
                <Text size="xs" c="dimmed" visibleFrom="xs">
                  {live ? 'Live' : 'Offline'}
                </Text>
              </Group>
            </Tooltip>
            <Menu position="bottom-end" withArrow>
              <Menu.Target>
                <UnstyledButton>
                  <Group gap={6}>
                    <Avatar size="sm" color="indigo" radius="xl">
                      {user.username.slice(0, 1).toUpperCase()}
                    </Avatar>
                    <Text size="sm" visibleFrom="xs">
                      {user.username}
                    </Text>
                    <Badge size="xs" variant="light" color={user.role === 'admin' ? 'indigo' : 'gray'} visibleFrom="sm">
                      {user.role === 'admin' ? 'Amministratore' : 'Operatore'}
                    </Badge>
                    <IconChevronDown size={14} />
                  </Group>
                </UnstyledButton>
              </Menu.Target>
              <Menu.Dropdown>
                <Menu.Item leftSection={<IconBook size={16} />} component="a" href="/manuale.pdf" target="_blank" rel="noopener">
                  Manuale
                </Menu.Item>
                <Menu.Item leftSection={<IconKey size={16} />} onClick={() => setPwd(true)}>
                  Cambia password
                </Menu.Item>
                <Menu.Item color="red" leftSection={<IconLogout size={16} />} onClick={logout}>
                  Esci
                </Menu.Item>
              </Menu.Dropdown>
            </Menu>
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="xs">
        {NAV.filter((n) => !n.admin || user.role === 'admin').map((n) => (
          <NavLink
            key={n.to}
            component={RouterLink}
            to={n.to}
            end={n.end}
            label={n.label}
            leftSection={<n.icon size={18} />}
            className="nav-link"
            active={n.end ? location.pathname === n.to : location.pathname.startsWith(n.to)}
            variant="light"
            style={{ borderRadius: 8 }}
          />
        ))}
      </AppShell.Navbar>

      <AppShell.Main>
        <MaintenanceBanner />
        <TestModeBanner />
        <Routes>
          <Route path="/" element={<Dashboard />} />
          <Route path="/concorsi" element={<Contests />} />
          <Route path="/concorsi/:id/*" element={<ContestPage />} />
          <Route path="/macchina" element={<Machine />} />
          <Route path="/monitoraggio" element={<Telemetry />} />
          <Route path="/sistema" element={<System />} />
          <Route path="/utenti" element={<Users />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell.Main>
      <PasswordModal opened={pwd} onClose={() => setPwd(false)} />
    </AppShell>
  );
}
