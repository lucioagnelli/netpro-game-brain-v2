import { useState } from 'react';
import { Paper, Text, Group, Badge, Modal, Button, Stack, ThemeIcon, Title, Anchor, Pagination } from '@mantine/core';
import { CONTEST_STATUS, fmtNum } from '../format.js';

export function StatCard({ label, value, hint, color, icon: Icon }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Group justify="space-between" align="flex-start" wrap="nowrap">
        <div>
          <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
            {label}
          </Text>
          <Text fw={700} size="xl" c={color}>
            {value}
          </Text>
          {hint && (
            <Text size="xs" c="dimmed">
              {hint}
            </Text>
          )}
        </div>
        {Icon && (
          <ThemeIcon variant="light" color={color ?? 'indigo'} size="lg" radius="md">
            <Icon size={20} />
          </ThemeIcon>
        )}
      </Group>
    </Paper>
  );
}

export function StatusBadge({ status }) {
  const s = CONTEST_STATUS[status] ?? { label: status, color: 'gray' };
  return (
    <Badge color={s.color} variant="light">
      {s.label}
    </Badge>
  );
}

export function MapBadge({ map, value }) {
  if (!value) return <Text c="dimmed">—</Text>;
  const s = map[value] ?? { label: value, color: 'gray' };
  return (
    <Badge color={s.color} variant="light">
      {s.label}
    </Badge>
  );
}

export function Section({ title, description, right, children }) {
  return (
    <Paper withBorder p="md" radius="md">
      <Group justify="space-between" align="flex-start" mb="sm">
        <div>
          <Title order={5}>{title}</Title>
          {description && (
            <Text size="sm" c="dimmed">
              {description}
            </Text>
          )}
        </div>
        {right}
      </Group>
      {children}
    </Paper>
  );
}

/** Finestra di conferma per azioni delicate. */
export function ConfirmModal({ opened, onClose, title, message, confirmLabel = 'Conferma', color = 'red', onConfirm }) {
  return (
    <Modal opened={opened} onClose={onClose} title={title} centered>
      <Stack>
        <Text size="sm">{message}</Text>
        <Group justify="flex-end">
          <Button variant="default" onClick={onClose}>
            Annulla
          </Button>
          <Button
            color={color}
            onClick={() => {
              onClose();
              onConfirm();
            }}
          >
            {confirmLabel}
          </Button>
        </Group>
      </Stack>
    </Modal>
  );
}

/** Bottone che chiede conferma prima di eseguire un'azione delicata. */
export function ConfirmButton({ title, message, confirmLabel = 'Conferma', color = 'red', onConfirm, loading, children, ...props }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button color={color} {...props} onClick={() => setOpen(true)} loading={loading}>
        {children}
      </Button>
      <ConfirmModal opened={open} onClose={() => setOpen(false)} title={title} message={message} confirmLabel={confirmLabel} color={color} onConfirm={onConfirm} />
    </>
  );
}

export function Download({ href, children }) {
  return (
    <Anchor href={href} download underline="never">
      {children}
    </Anchor>
  );
}

/** Totale risultati e paginazione per le tabelle lato server. */
export function Pager({ data, page, setPage }) {
  if (!data) return null;
  const pages = Math.max(1, Math.ceil(data.total / data.pageSize));
  return (
    <Group justify="space-between" mt="sm">
      <Text size="sm" c="dimmed">
        {fmtNum(data.total)} risultati
      </Text>
      {pages > 1 && <Pagination total={pages} value={page} onChange={setPage} size="sm" />}
    </Group>
  );
}
