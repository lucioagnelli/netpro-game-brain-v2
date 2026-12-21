import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Stack, SimpleGrid, Grid, SegmentedControl, NumberInput, Select, Group, Button, Text, Alert, Table, Badge, ActionIcon, Tooltip, Paper, Anchor } from '@mantine/core';
import {
  IconPlayerPlay,
  IconPlayerPause,
  IconPlayerSkipBack,
  IconPlayerSkipForward,
  IconPlayerTrackPrev,
  IconPlayerTrackNext,
  IconTruckDelivery,
  IconGift,
  IconAlertTriangle,
  IconDice,
  IconInfoCircle,
  IconPackage,
  IconClockHour4,
} from '@tabler/icons-react';
import { useAction } from '../../api.js';
import { Section, StatCard } from '../../components/ui.jsx';
import MachineFrontView from '../../components/MachineFrontView.jsx';
import { fmtNum, fmtDuration, WEEKDAYS_SHORT } from '../../format.js';

/*
 * Simulatore del concorso: ripercorre il concorso dal primo all'ultimo giorno sul piano vincite, con i
 * refill della regola del concorso, senza toccare nulla (nessuna giocata, codice o erogazione).
 * La linea del tempo conta solo le ore di apertura.
 */

const SPEEDS = [
  { value: '3600', label: '1 ora/s' },
  { value: '14400', label: '4 ore/s' },
  { value: 'day', label: '1 giorno/s' },
];
const weekday = (date) => WEEKDAYS_SHORT[new Date(`${date}T00:00:00Z`).getUTCDay() || 7];
const dm = (date) => `${date.slice(8, 10)}/${date.slice(5, 7)}`;
const toSec = (hms) => {
  const [h, m, s] = hms.split(':').map(Number);
  return h * 3600 + m * 60 + (s || 0);
};
const hms = (sec) => [Math.floor(sec / 3600), Math.floor((sec % 3600) / 60), Math.floor(sec % 60)].map((n) => String(n).padStart(2, '0')).join(':');

export default function Simulator({ contest }) {
  const id = String(contest.id);
  const [params, setParams] = useState({ traffic: 'instant', plays_per_day: 300, refill: 'plan', refill_delay_min: 60, seed: 1 });
  const [sim, setSim] = useState(null);
  const run = useAction({ path: `/contests/${id}/simulate`, onSuccess: (r) => setSim(r) });
  const set = (patch) => setParams((p) => ({ ...p, ...patch }));
  const go = (p = params) => run.mutate({ body: p });

  return (
    <Stack>
      <Section
        title="Ipotesi della simulazione"
        description="La simulazione segue il piano vincite, le piste e la regola di refill del concorso. Non tocca nulla: nessuna giocata, nessun codice usato, nessuna erogazione."
      >
        <Stack>
          <SimpleGrid cols={{ base: 1, md: 2 }}>
            <Stack gap={6}>
              <Text size="sm" fw={600}>
                Affluenza
              </Text>
              <SegmentedControl
                value={params.traffic}
                onChange={(traffic) => set({ traffic })}
                data={[
                  { value: 'instant', label: 'Ogni momento vinto subito' },
                  { value: 'plays', label: 'Giocate previste al giorno' },
                ]}
              />
              {params.traffic === 'plays' ? (
                <NumberInput
                  label="Giocate al giorno (media)"
                  description="Distribuite a caso nell'orario di apertura; le giornate più lunghe ne ricevono di più. Un momento vincente è vinto dalla prima giocata successiva."
                  value={params.plays_per_day}
                  onChange={(v) => set({ plays_per_day: v })}
                  min={1}
                  max={20000}
                  allowDecimal={false}
                  thousandSeparator="."
                  decimalSeparator=","
                />
              ) : (
                <Text size="xs" c="dimmed">
                  Ogni momento vincente viene vinto appena scatta: è il caso in cui la macchina si svuota più in fretta.
                </Text>
              )}
            </Stack>
            <Stack gap={6}>
              <Text size="sm" fw={600}>
                Refill dell'operatore
              </Text>
              <Select
                value={params.refill}
                onChange={(refill) => set({ refill })}
                allowDeselect={false}
                data={[
                  { value: 'plan', label: 'Nel momento previsto (come il calendario dei refill)' },
                  { value: 'delay', label: 'Con un ritardo' },
                  { value: 'morning', label: 'Una volta al giorno, all’apertura' },
                ]}
              />
              {params.refill === 'delay' && (
                <NumberInput
                  label="Ritardo (minuti di apertura)"
                  value={params.refill_delay_min}
                  onChange={(v) => set({ refill_delay_min: v })}
                  min={1}
                  max={1440}
                  allowDecimal={false}
                />
              )}
              <Text size="xs" c="dimmed">
                Regola di refill del concorso: <RuleText contest={contest} />. Si cambia nella scheda{' '}
                <Anchor component={Link} to={`/concorsi/${id}/refill`} size="xs">
                  Refill
                </Anchor>
                .
              </Text>
            </Stack>
          </SimpleGrid>
          <Group justify="flex-end">
            <Tooltip label="Ripete la simulazione con un'altra estrazione casuale (piste e orari delle giocate)">
              <Button
                variant="default"
                leftSection={<IconDice size={16} />}
                disabled={!sim}
                onClick={() => {
                  const p = { ...params, seed: params.seed + 1 };
                  setParams(p);
                  go(p);
                }}
              >
                Nuova estrazione
              </Button>
            </Tooltip>
            <Button leftSection={<IconPlayerPlay size={16} />} loading={run.isPending} onClick={() => go()}>
              {sim ? 'Ricalcola' : 'Simula il concorso'}
            </Button>
          </Group>
        </Stack>
      </Section>

      {!sim && !contest.plan_generated_at && (
        <Alert color="orange" icon={<IconInfoCircle size={18} />}>
          La simulazione segue i momenti vincenti: genera prima il piano nella scheda{' '}
          <Anchor component={Link} to={`/concorsi/${id}/piano`}>
            Piano vincite
          </Anchor>
          .
        </Alert>
      )}
      {sim && <Result sim={sim} />}
    </Stack>
  );
}

function RuleText({ contest }) {
  if (contest.refill_mode !== 'threshold') return <b>a macchina vuota</b>;
  return (
    <b>
      sotto {contest.refill_threshold} {contest.refill_unit === 'slot' ? 'pezzi per pista' : 'pezzi'}
    </b>
  );
}

function Result({ sim }) {
  const s = sim.summary;
  const multi = sim.contest.prize_mode === 'multi';
  // Posizione sulla linea del tempo (secondi di apertura dall'inizio).
  const [cursor, setCursor] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState('14400');
  useEffect(() => {
    setCursor(0);
    setPlaying(false);
  }, [sim]);

  const openDays = useMemo(() => sim.days.filter((d) => !d.closed && d.x1 > d.x0), [sim]);
  const daySpan = useMemo(() => (openDays.length ? sim.total_x / openDays.length : 43200), [openDays, sim.total_x]);
  const timeAt = useCallback(
    (x) => {
      const d = openDays.find((d) => x <= d.x1) ?? openDays[openDays.length - 1];
      if (!d) return null;
      return { date: d.date, time: hms(toSec(d.open) + Math.max(0, Math.min(x, d.x1) - d.x0)) };
    },
    [openDays],
  );

  // Riproduzione: avanza il cursore alla velocità scelta (secondi di apertura al secondo).
  const raf = useRef(0);
  useEffect(() => {
    if (!playing) return undefined;
    let prev = performance.now();
    const rate = speed === 'day' ? daySpan : Number(speed);
    const step = (t) => {
      const dt = (t - prev) / 1000;
      prev = t;
      setCursor((c) => {
        const n = Math.min(sim.total_x, c + dt * rate);
        if (n >= sim.total_x) setPlaying(false);
        return n;
      });
      raf.current = requestAnimationFrame(step);
    };
    raf.current = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf.current);
  }, [playing, speed, daySpan, sim.total_x]);

  // Eventi fino al cursore e scorta di ogni pista in quel momento.
  const ev = sim.events;
  const n = useMemo(() => {
    let lo = 0;
    let hi = ev.length;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (ev[mid].x <= cursor) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }, [ev, cursor]);
  const state = useMemo(() => {
    const stock = new Map(sim.machine.slots.filter((x) => x.used).map((x) => [x.code, 0]));
    let wins = 0;
    let empty = 0;
    let refills = 0;
    let lastWin = null;
    for (let i = 0; i < n; i++) {
      const e = ev[i];
      if (e.fill) for (const [code, q] of e.fill) stock.set(code, stock.get(code) + q);
      if (e.k === 'win') {
        stock.set(e.slot, stock.get(e.slot) - 1);
        wins++;
        lastWin = e;
      } else if (e.k === 'empty') empty++;
      else if (e.k === 'refill') refills++;
    }
    return { stock, wins, empty, refills, lastWin };
  }, [ev, n, sim.machine.slots]);

  const total = [...state.stock.values()].reduce((a, b) => a + b, 0);
  const now = timeAt(cursor);
  const nextRefill = ev.slice(n).find((e) => e.k === 'refill');
  const nextWin = ev.slice(n).find((e) => e.k === 'win' || e.k === 'empty');
  // Giocate non vincenti fino al cursore (posizioni singole se disponibili, altrimenti per intervallo).
  const pl = sim.plays;
  const loseN = useMemo(() => {
    if (!pl) return 0;
    if (pl.lose_xs) return upper(pl.lose_xs, cursor);
    const full = Math.floor(cursor / pl.bucket_s);
    return pl.lose.slice(0, full).reduce((a, b) => a + b, 0) + Math.round((pl.lose[full] ?? 0) * ((cursor % pl.bucket_s) / pl.bucket_s));
  }, [pl, cursor]);
  const losing = pl?.lose_xs
    ? pl.lose_xs.slice(Math.max(0, loseN - 8), loseN).map((x) => {
        const t = timeAt(x);
        return { k: 'lose', x, t: `${t.date} ${t.time}` };
      })
    : [];
  const recent = [...ev.slice(Math.max(0, n - 8), n).filter((e) => e.k !== 'load' || n <= 8), ...losing].sort((a, b) => b.x - a.x).slice(0, 8);
  const highlight = state.lastWin && cursor - state.lastWin.x < 900 ? state.lastWin.slot : null;
  const slots = sim.machine.slots.map((x) => ({ ...x, idle: false, stock: x.used ? state.stock.get(x.code) : null }));

  const seekEvent = (dir, kind) => {
    setPlaying(false);
    if (dir > 0) {
      const e = ev.slice(n).find((e) => e.x > cursor && (!kind || e.k === kind));
      setCursor(e ? e.x : sim.total_x);
    } else {
      const before = ev.slice(0, n).filter((e) => e.x < cursor && (!kind || e.k === kind));
      setCursor(before.length ? before[before.length - 1].x : 0);
    }
  };

  return (
    <Stack>
      <SimpleGrid cols={{ base: 2, md: 4 }}>
        <StatCard label="Premi erogati" value={fmtNum(s.wins)} hint={`su ${fmtNum(s.moments)} momenti vincenti`} icon={IconGift} color="teal" />
        <StatCard
          label="Refill"
          value={fmtNum(s.refills)}
          hint={`${fmtNum(s.refill_pieces)} pezzi in ${s.refill_days} ${s.refill_days === 1 ? 'giorno' : 'giorni'} · carico iniziale ${fmtNum(s.initial)}`}
          icon={IconTruckDelivery}
          color="orange"
        />
        <StatCard
          label="Vincite a macchina vuota"
          value={fmtNum(s.empty)}
          hint={s.empty ? 'la molla gira ma il premio non c’è' : 'la scorta basta sempre'}
          icon={IconAlertTriangle}
          color={s.empty ? 'red' : 'teal'}
        />
        <StatCard
          label={sim.params.traffic === 'plays' ? 'Giocate simulate' : 'Attesa delle vincite'}
          value={sim.params.traffic === 'plays' ? fmtNum(s.plays) : 'nessuna'}
          hint={
            sim.params.traffic === 'plays'
              ? `${fmtNum(s.losing)} non vincenti · attesa media di un momento ${fmtDuration(s.wait_avg_s)}${s.codes != null ? ` · codici generati ${fmtNum(s.codes)}` : ''}`
              : 'ogni momento è vinto appena scatta'
          }
          icon={IconClockHour4}
          color="indigo"
        />
      </SimpleGrid>
      {(s.lost > 0 || s.unassigned > 0 || (s.codes != null && sim.params.traffic === 'plays' && s.plays > s.codes)) && (
        <Alert color="orange" icon={<IconAlertTriangle size={18} />}>
          {s.lost > 0 && <div>{fmtNum(s.lost)} momenti vincenti decadono a fine giornata senza essere giocati (regola dei momenti non giocati del concorso).</div>}
          {s.unassigned > 0 && <div>{fmtNum(s.unassigned)} momenti vincenti restano senza giocata alla fine del concorso.</div>}
          {s.codes != null && sim.params.traffic === 'plays' && s.plays > s.codes && (
            <div>
              Servirebbero {fmtNum(s.plays)} codici di gioco, ne sono stati generati {fmtNum(s.codes)}.
            </div>
          )}
        </Alert>
      )}

      <Paper withBorder p="md" radius="md">
        <Group justify="space-between" mb="xs" wrap="wrap">
          <Group gap={4}>
            <Tooltip label="Inizio">
              <ActionIcon variant="default" size="lg" onClick={() => (setPlaying(false), setCursor(0))}>
                <IconPlayerSkipBack size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Refill precedente">
              <ActionIcon variant="default" size="lg" onClick={() => seekEvent(-1, 'refill')}>
                <IconTruckDelivery size={18} style={{ transform: 'scaleX(-1)' }} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Evento precedente">
              <ActionIcon variant="default" size="lg" onClick={() => seekEvent(-1)}>
                <IconPlayerTrackPrev size={18} />
              </ActionIcon>
            </Tooltip>
            <Button
              leftSection={playing ? <IconPlayerPause size={18} /> : <IconPlayerPlay size={18} />}
              onClick={() => {
                if (cursor >= sim.total_x) setCursor(0);
                setPlaying((p) => !p);
              }}
              w={110}
            >
              {playing ? 'Pausa' : 'Play'}
            </Button>
            <Tooltip label="Evento successivo">
              <ActionIcon variant="default" size="lg" onClick={() => seekEvent(1)}>
                <IconPlayerTrackNext size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Refill successivo">
              <ActionIcon variant="default" size="lg" color="orange" onClick={() => seekEvent(1, 'refill')}>
                <IconTruckDelivery size={18} />
              </ActionIcon>
            </Tooltip>
            <Tooltip label="Fine">
              <ActionIcon variant="default" size="lg" onClick={() => (setPlaying(false), setCursor(sim.total_x))}>
                <IconPlayerSkipForward size={18} />
              </ActionIcon>
            </Tooltip>
          </Group>
          <Group gap="xs">
            <Text size="sm" c="dimmed">
              Velocità
            </Text>
            <SegmentedControl size="xs" value={speed} onChange={setSpeed} data={SPEEDS} />
          </Group>
        </Group>
        <Timeline sim={sim} cursor={cursor} onSeek={(x) => (setPlaying(false), setCursor(x))} />
      </Paper>

      <Grid>
        <Grid.Col span={{ base: 12, md: 5 }}>
          <Paper withBorder p="md" radius="md">
            <MachineFrontView
              rows={sim.machine.rows}
              cols={sim.machine.cols}
              slots={slots}
              highlight={highlight}
              kiosk={{ screen: { name: 'simulation', detail: now ? `${weekday(now.date)} ${dm(now.date)} · ${now.time.slice(0, 5)}` : null } }}
            />
          </Paper>
        </Grid.Col>
        <Grid.Col span={{ base: 12, md: 7 }}>
          <Stack>
            <Paper withBorder p="md" radius="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700}>
                Momento simulato
              </Text>
              <Text size="xl" fw={800}>
                {now ? `${weekday(now.date)} ${dm(now.date)} · ${now.time.slice(0, 5)}` : '—'}
              </Text>
              <SimpleGrid cols={2} mt="sm" spacing="xs">
                <Info label="Premi nella macchina" value={`${fmtNum(total)} / ${fmtNum(sim.machine.capacity)}`} />
                <Info label="Premi erogati" value={`${fmtNum(state.wins)} / ${fmtNum(s.wins)}`} />
                <Info label="Refill fatti" value={`${fmtNum(state.refills)} / ${fmtNum(s.refills)}`} />
                <Info label="Vincite a macchina vuota" value={fmtNum(state.empty)} color={state.empty ? 'red' : undefined} />
                {pl && <Info label="Giocate finora" value={`${fmtNum(loseN + state.wins + state.empty)} · non vincenti ${fmtNum(loseN)}`} />}
                <Info
                  label="Prossimo refill"
                  value={
                    nextRefill
                      ? `${weekday(nextRefill.t.slice(0, 10))} ${dm(nextRefill.t)} ${nextRefill.t.slice(11, 16)} · +${nextRefill.q}${nextRefill.prize ? ` ${nextRefill.prize}` : ''}`
                      : 'nessuno'
                  }
                  color="orange"
                />
                <Info label="Prossima vincita" value={nextWin ? `${weekday(nextWin.t.slice(0, 10))} ${dm(nextWin.t)} ${nextWin.t.slice(11, 16)}` : 'nessuna'} />
              </SimpleGrid>
              {multi && (
                <Group gap="xs" mt="sm">
                  {sim.groups.map((g) => {
                    const st = sim.machine.slots.filter((x) => x.used && String(x.prize?.id) === g.key).reduce((a, x) => a + state.stock.get(x.code), 0);
                    return (
                      <Badge key={g.key} variant="light" size="lg" color={st === 0 ? 'red' : 'gray'}>
                        {g.prize}: {st}/{g.capacity}
                      </Badge>
                    );
                  })}
                </Group>
              )}
            </Paper>
            <Paper withBorder p="md" radius="md">
              <Text size="xs" c="dimmed" tt="uppercase" fw={700} mb={6}>
                Ultimi eventi
              </Text>
              {recent.length === 0 ? (
                <Text size="sm" c="dimmed">
                  Premi Play o trascina il cursore sulla linea del tempo.
                </Text>
              ) : (
                <Stack gap={4}>
                  {recent.map((e, i) => (
                    <EventRow key={`${e.x}-${i}`} e={e} />
                  ))}
                </Stack>
              )}
            </Paper>
          </Stack>
        </Grid.Col>
      </Grid>

      <Daily sim={sim} onSeek={(x) => (setPlaying(false), setCursor(x))} />
    </Stack>
  );
}

/** Quanti valori dell'array ordinato sono <= x. */
function upper(arr, x) {
  let lo = 0;
  let hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] <= x) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

function Info({ label, value, color }) {
  return (
    <div>
      <Text size="xs" c="dimmed">
        {label}
      </Text>
      <Text fw={700} c={color}>
        {value}
      </Text>
    </div>
  );
}

function EventRow({ e }) {
  const when = `${dm(e.t)} ${e.t.slice(11, 16)}`;
  const P = e.prize ? ` · ${e.prize}` : '';
  const rows = {
    load: { icon: IconPackage, color: 'blue', text: `Carico iniziale: ${e.q} pezzi${P}` },
    refill: { icon: IconTruckDelivery, color: 'orange', text: `Refill: +${e.q} pezzi (ne restavano ${e.before})${P}` },
    win: { icon: IconGift, color: 'teal', text: `Vincita: premio dalla pista ${e.slot}${P}` },
    empty: { icon: IconAlertTriangle, color: 'red', text: `Vincita a macchina vuota${P}` },
    lost: { icon: IconClockHour4, color: 'gray', text: `Momento vincente non giocato${P}` },
    lose: { icon: IconPlayerPlay, color: 'gray', text: 'Giocata non vincente' },
  }[e.k];
  const Icon = rows.icon;
  return (
    <Group gap="xs" wrap="nowrap">
      <Icon size={16} color={`var(--mantine-color-${rows.color}-6)`} />
      <Text size="sm" c="dimmed" w={110} style={{ whiteSpace: 'nowrap', flex: 'none' }} className="mono">
        {when}
      </Text>
      <Text size="sm">{rows.text}</Text>
    </Group>
  );
}

/**
 * Linea del tempo (solo ore di apertura): scorta della macchina, refill (arancio), vincite a
 * macchina vuota (rosso), giorni e cursore. Si trascina o si tocca per spostarsi.
 */
function Timeline({ sim, cursor, onSeek }) {
  const W = 1000;
  const TOP = 14;
  const CH = 110; // altezza del grafico della scorta
  const PH = sim.plays ? 44 : 0; // istogramma delle giocate sotto la scorta
  const B = TOP + CH + (PH ? PH + 8 : 0); // base per giorni e refill
  const H = B + 46;
  const T = Math.max(1, sim.total_x);
  const X = (x) => (x / T) * W;
  const cap = Math.max(1, sim.machine.capacity);
  const Y = (v) => TOP + CH - (v / cap) * CH;
  const svg = useRef(null);
  const drag = useRef(false);

  const path = useMemo(() => {
    let d = `M0 ${Y(0)}`;
    let last = 0;
    for (const e of sim.events) {
      if (e.total == null) continue;
      d += ` L${X(e.x).toFixed(1)} ${Y(last).toFixed(1)} L${X(e.x).toFixed(1)} ${Y(e.total).toFixed(1)}`;
      last = e.total;
    }
    d += ` L${W} ${Y(last).toFixed(1)}`;
    return { line: d, area: `${d} L${W} ${Y(0)} Z` };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sim]);

  const openDays = sim.days.filter((d) => !d.closed && d.x1 > d.x0);
  const every = Math.max(1, Math.ceil(openDays.length / 14)); // etichette leggibili anche su concorsi lunghi
  const refills = sim.events.filter((e) => e.k === 'refill');
  const empties = sim.events.filter((e) => e.k === 'empty');
  const seek = (ev) => {
    const r = svg.current.getBoundingClientRect();
    onSeek(Math.max(0, Math.min(T, ((ev.clientX - r.left) / r.width) * T)));
  };

  return (
    <svg
      ref={svg}
      viewBox={`0 0 ${W} ${H}`}
      className="sim-timeline"
      onPointerDown={(e) => {
        drag.current = true;
        e.currentTarget.setPointerCapture(e.pointerId);
        seek(e);
      }}
      onPointerMove={(e) => drag.current && seek(e)}
      onPointerUp={() => (drag.current = false)}
      onPointerCancel={() => (drag.current = false)}
    >
      {openDays.map((d, i) => (
        <g key={d.date}>
          <rect x={X(d.x0)} y={TOP} width={Math.max(0, X(d.x1) - X(d.x0))} height={CH} fill={i % 2 ? '#f8f9fa' : '#fff'} />
          <line x1={X(d.x0)} x2={X(d.x0)} y1={TOP} y2={B + 6} stroke="#dee2e6" />
          {i % every === 0 && (
            <text x={X(d.x0) + 3} y={B + 20} fontSize={11} fill="#868e96">
              {weekday(d.date)} {dm(d.date)}
            </text>
          )}
        </g>
      ))}
      {PH > 0 && <PlaysBars plays={sim.plays} X={X} y0={TOP + CH + 6} h={PH} />}
      <path d={path.area} fill="rgba(18,184,134,.18)" />
      <path d={path.line} fill="none" stroke="#12b886" strokeWidth={1.6} />
      <text x={4} y={TOP + 10} fontSize={10} fill="#868e96">
        {cap} pezzi
      </text>
      {refills.map((e, i) => (
        <g key={`r${i}`}>
          <title>{`Refill ${e.t.slice(8, 10)}/${e.t.slice(5, 7)} ${e.t.slice(11, 16)}: +${e.q} pezzi${e.prize ? ` (${e.prize})` : ''}`}</title>
          <line x1={X(e.x)} x2={X(e.x)} y1={TOP} y2={TOP + CH} stroke="#fd7e14" strokeWidth={1.5} strokeDasharray="3 2" />
          <path d={`M${X(e.x) - 5} ${B + 34} L${X(e.x) + 5} ${B + 34} L${X(e.x)} ${B + 26} Z`} fill="#fd7e14" />
        </g>
      ))}
      {empties.map((e, i) => (
        <line key={`e${i}`} x1={X(e.x)} x2={X(e.x)} y1={TOP} y2={TOP + 8} stroke="#fa5252" strokeWidth={2} />
      ))}
      <line x1={X(cursor)} x2={X(cursor)} y1={4} y2={H - 4} stroke="#1c7ed6" strokeWidth={2.5} />
      <circle cx={X(cursor)} cy={6} r={5} fill="#1c7ed6" />
      <text x={W - 4} y={H - 4} fontSize={10} fill="#adb5bd" textAnchor="end">
        {PH ? (
          <>
            <tspan fill="#adb5bd">■</tspan> giocate non vincenti <tspan fill="#12b886">■</tspan> vincenti ·{' '}
          </>
        ) : null}
        <tspan fill="#fd7e14">▲</tspan> refill · solo ore di apertura
      </text>
    </svg>
  );
}

/** Giocate per intervallo: non vincenti (grigio) e vincenti (verde), impilate. */
function PlaysBars({ plays, X, y0, h }) {
  const max = Math.max(1, ...plays.lose.map((l, i) => l + plays.win[i]));
  const w = Math.max(0.6, X(plays.bucket_s) - 0.4);
  return (
    <g>
      <rect x={0} y={y0} width={1000} height={h} fill="#f8f9fa" />
      {plays.lose.map((l, i) => {
        const wn = plays.win[i];
        if (!l && !wn) return null;
        const hl = (l / max) * h;
        const hw = (wn / max) * h;
        const x = X(i * plays.bucket_s);
        return (
          <g key={i}>
            <title>{`${l} giocate non vincenti, ${wn} vincenti`}</title>
            <rect x={x} y={y0 + h - hl} width={w} height={hl} fill="#adb5bd" />
            {wn > 0 && <rect x={x} y={y0 + h - hl - hw} width={w} height={hw} fill="#12b886" />}
          </g>
        );
      })}
      <text x={4} y={y0 + 10} fontSize={10} fill="#868e96">
        giocate (max {max} ogni {Math.round(plays.bucket_s / 60)} min)
      </text>
    </g>
  );
}

function Daily({ sim, onSeek }) {
  const plays = sim.params.traffic === 'plays';
  const firstX = new Map(sim.days.map((d) => [d.date, d.x0]));
  return (
    <Section title="Giorno per giorno" description="Clic su un giorno per spostare la simulazione alla sua apertura.">
      <Table.ScrollContainer minWidth={640}>
        <Table verticalSpacing={4} fz="sm" highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Giorno</Table.Th>
              {plays && <Table.Th ta="right">Giocate</Table.Th>}
              {plays && <Table.Th ta="right">Non vincenti</Table.Th>}
              <Table.Th ta="right">Premi erogati</Table.Th>
              <Table.Th ta="right">A macchina vuota</Table.Th>
              {plays && <Table.Th ta="right">Momenti non giocati</Table.Th>}
              <Table.Th ta="right">Refill</Table.Th>
              <Table.Th ta="right">Pezzi caricati</Table.Th>
              <Table.Th ta="right">Scorta a fine giornata</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {sim.daily.map((d) => (
              <Table.Tr
                key={d.date}
                style={{ cursor: d.closed ? undefined : 'pointer' }}
                onClick={() => !d.closed && onSeek(firstX.get(d.date))}
                c={d.closed ? 'dimmed' : undefined}
              >
                <Table.Td>
                  {weekday(d.date)} {dm(d.date)}
                  {d.closed ? ' · chiuso' : ''}
                </Table.Td>
                {plays && <Table.Td ta="right">{fmtNum(d.plays)}</Table.Td>}
                {plays && <Table.Td ta="right">{fmtNum(d.losing)}</Table.Td>}
                <Table.Td ta="right">{fmtNum(d.wins)}</Table.Td>
                <Table.Td ta="right" c={d.empty ? 'red' : undefined} fw={d.empty ? 700 : undefined}>
                  {fmtNum(d.empty)}
                </Table.Td>
                {plays && <Table.Td ta="right">{fmtNum(d.lost)}</Table.Td>}
                <Table.Td ta="right" c={d.refills ? 'orange' : undefined} fw={d.refills ? 700 : undefined}>
                  {fmtNum(d.refills)}
                </Table.Td>
                <Table.Td ta="right">{d.pieces ? `+${fmtNum(d.pieces)}` : '—'}</Table.Td>
                <Table.Td ta="right">{fmtNum(d.stock_end)}</Table.Td>
              </Table.Tr>
            ))}
          </Table.Tbody>
        </Table>
      </Table.ScrollContainer>
    </Section>
  );
}
