import { Routes, Route, useParams, useNavigate, useLocation, Link, Navigate } from 'react-router';
import { Title, Group, Text, Tabs, Stack, Anchor, Center, Loader, Button } from '@mantine/core';
import {
  IconInfoCircle,
  IconGift,
  IconClock,
  IconCalendarStats,
  IconTicket,
  IconList,
  IconChartBar,
  IconTruckDelivery,
  IconFileTypePdf,
  IconDeviceMobile,
  IconFlask,
  IconTimeline,
} from '@tabler/icons-react';
import { useApi } from '../api.js';
import { StatusBadge } from '../components/ui.jsx';
import { fmtDate } from '../format.js';
import Overview from './contest/Overview.jsx';
import Hours from './contest/Hours.jsx';
import Plan from './contest/Plan.jsx';
import Prizes from './contest/Prizes.jsx';
import Codes from './contest/Codes.jsx';
import Plays from './contest/Plays.jsx';
import Stats from './contest/Stats.jsx';
import Refill from './contest/Refill.jsx';
import Touchscreen from './contest/Touchscreen.jsx';
import Tests from './contest/Tests.jsx';
import Simulator from './contest/Simulator.jsx';

const TABS = [
  { value: 'riepilogo', label: 'Riepilogo', icon: IconInfoCircle },
  { value: 'orari', label: 'Orari', icon: IconClock },
  { value: 'premi', label: 'Premi', icon: IconGift },
  { value: 'piano', label: 'Piano vincite', icon: IconCalendarStats },
  { value: 'refill', label: 'Refill', icon: IconTruckDelivery },
  { value: 'simulazione', label: 'Simulazione', icon: IconTimeline },
  { value: 'codici', label: 'Codici', icon: IconTicket },
  { value: 'touchscreen', label: 'Touchscreen', icon: IconDeviceMobile },
  { value: 'prove', label: 'Prove', icon: IconFlask },
  { value: 'giocate', label: 'Giocate', icon: IconList },
  { value: 'statistiche', label: 'Statistiche', icon: IconChartBar },
];

export default function ContestPage() {
  const { id } = useParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { data: contest, error } = useApi(['contest', id], `/contests/${id}`, { placeholderData: undefined });
  const tab = location.pathname.split('/')[3] || 'riepilogo';

  if (error?.status === 404) return <Navigate to="/concorsi" replace />;
  if (!contest) {
    return (
      <Center h={200}>
        <Loader />
      </Center>
    );
  }

  return (
    <Stack>
      <Group justify="space-between" align="flex-start">
        <div>
          <Anchor component={Link} to="/concorsi" size="sm">
            ← Concorsi
          </Anchor>
          <Group gap="sm" mt={4}>
            <Title order={2}>{contest.name}</Title>
            <StatusBadge status={contest.status} />
          </Group>
          <Text c="dimmed">
            <span className="mono">{contest.code}</span> · {contest.venue}
            {contest.city ? `, ${contest.city}` : ''} · {fmtDate(contest.start_date)} → {fmtDate(contest.end_date)}
          </Text>
        </div>
        <Button component="a" href={`/api/contests/${id}/report.pdf`} download variant="light" color="red" leftSection={<IconFileTypePdf size={18} />}>
          Riepilogo PDF
        </Button>
      </Group>
      <Tabs value={tab} onChange={(v) => navigate(`/concorsi/${id}${v === 'riepilogo' ? '' : `/${v}`}`)} keepMounted={false}>
        <Tabs.List>
          {TABS.filter((t) => t.value !== 'codici' || contest.use_codes || contest.codes > 0 || tab === 'codici').map((t) => (
            <Tabs.Tab key={t.value} value={t.value} leftSection={<t.icon size={16} />}>
              {t.label}
            </Tabs.Tab>
          ))}
        </Tabs.List>
      </Tabs>
      <Routes>
        <Route index element={<Overview contest={contest} />} />
        <Route path="orari" element={<Hours contest={contest} />} />
        <Route path="premi" element={<Prizes contest={contest} />} />
        <Route path="piano" element={<Plan contest={contest} />} />
        <Route path="refill" element={<Refill contest={contest} />} />
        <Route path="simulazione" element={<Simulator contest={contest} />} />
        <Route path="codici" element={<Codes contest={contest} />} />
        <Route path="touchscreen" element={<Touchscreen contest={contest} />} />
        <Route path="prove" element={<Tests contest={contest} />} />
        <Route path="giocate" element={<Plays contest={contest} />} />
        <Route path="statistiche" element={<Stats contest={contest} />} />
      </Routes>
    </Stack>
  );
}
