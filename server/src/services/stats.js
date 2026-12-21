import { dayOf, dateRange } from '../time.js';
import { getContest, activeContest, nextContest } from './contests.js';
import { codesSummary } from './codes.js';
import { getPlan } from './plan.js';
import { getRefill } from './refill.js';

export function contestStats(db, contestId, now) {
  const contest = getContest(db, contestId, now);
  const id = contest.id;
  const totals = db
    .prepare(
      `SELECT COALESCE(SUM(result != 'rejected'), 0) AS plays, COALESCE(SUM(result = 'win'), 0) AS wins,
              COALESCE(SUM(result = 'lose'), 0) AS losses, COALESCE(SUM(result = 'rejected'), 0) AS rejected,
              COALESCE(SUM(delivery = 'delivered'), 0) AS delivered, COALESCE(SUM(delivery = 'pending'), 0) AS pending,
              COALESCE(SUM(delivery = 'failed'), 0) AS failed,
              MIN(CASE WHEN result != 'rejected' THEN played_at END) AS first_play,
              MAX(CASE WHEN result != 'rejected' THEN played_at END) AS last_play
         FROM plays WHERE contest_id = ?`,
    )
    .get(id);

  const playsByDay = new Map(
    db
      .prepare(
        `SELECT substr(played_at, 1, 10) AS date, SUM(result != 'rejected') AS plays, SUM(result = 'win') AS wins,
                SUM(result = 'rejected') AS rejected
           FROM plays WHERE contest_id = ? GROUP BY 1`,
      )
      .all(id)
      .map((r) => [r.date, r]),
  );
  const plan = getPlan(db, id, now);
  const byDay = plan.days.map((d) => {
    const r = playsByDay.get(d.date);
    return { date: d.date, weekday: d.weekday, closed: d.closed, planned: d.prizes, plays: r?.plays ?? 0, wins: r?.wins ?? 0, rejected: r?.rejected ?? 0 };
  });

  const hours = db
    .prepare(
      `SELECT CAST(substr(played_at, 12, 2) AS INTEGER) AS hour, SUM(result != 'rejected') AS plays, SUM(result = 'win') AS wins
         FROM plays WHERE contest_id = ? GROUP BY 1`,
    )
    .all(id);
  const hourMap = new Map(hours.map((h) => [h.hour, h]));
  const byHour = Array.from({ length: 24 }, (_, h) => ({ hour: h, plays: hourMap.get(h)?.plays ?? 0, wins: hourMap.get(h)?.wins ?? 0 }));

  const weekdays = db
    .prepare(
      `SELECT CAST(strftime('%w', played_at) AS INTEGER) AS w, SUM(result != 'rejected') AS plays, SUM(result = 'win') AS wins
         FROM plays WHERE contest_id = ? GROUP BY 1`,
    )
    .all(id);
  const wdMap = new Map(weekdays.map((r) => [r.w === 0 ? 7 : r.w, r]));
  const daysCount = new Map();
  for (const d of dateRange(contest.start_date, contest.end_date)) {
    if (d > dayOf(now)) break;
    const w = new Date(`${d}T00:00:00Z`).getUTCDay() || 7;
    daysCount.set(w, (daysCount.get(w) ?? 0) + 1);
  }
  const byWeekday = [1, 2, 3, 4, 5, 6, 7].map((w) => {
    const r = wdMap.get(w);
    const n = daysCount.get(w) ?? 0;
    return { weekday: w, plays: r?.plays ?? 0, wins: r?.wins ?? 0, avg: n ? Math.round(((r?.plays ?? 0) / n) * 10) / 10 : 0 };
  });

  const rejectedBy = db.prepare("SELECT reason, COUNT(*) AS n FROM plays WHERE contest_id = ? AND result = 'rejected' GROUP BY reason ORDER BY n DESC").all(id);

  const today = dayOf(now);
  const todayRow = playsByDay.get(today);
  const activeDays = byDay.filter((d) => d.date <= today && d.plays > 0).length;
  return {
    contest,
    totals: {
      ...totals,
      win_rate: totals.plays ? totals.wins / totals.plays : 0,
      avg_per_day: activeDays ? Math.round((totals.plays / activeDays) * 10) / 10 : 0,
      today_plays: todayRow?.plays ?? 0,
      today_wins: todayRow?.wins ?? 0,
    },
    plan: plan.summary,
    codes: codesSummary(db, id),
    byDay,
    byHour,
    byWeekday,
    rejectedBy,
  };
}

export function dashboard(db, now) {
  const active = activeContest(db, now);
  const next = nextContest(db, now);
  const contest = active ?? next;
  let stats = null;
  let recent = [];
  let refill = null;
  let lastSlot = null;
  if (contest) {
    stats = contestStats(db, contest.id, now);
    const r = getRefill(db, contest.id, now);
    refill = { stock: r.stock, capacity: r.machine.capacity, tracked: r.tracked, next_visit: r.next_visit, refill_count: r.refill_count, initial_load: r.initial_load };
    recent = db.prepare('SELECT id, played_at, code, result, reason, delivery, slot_code FROM plays WHERE contest_id = ? ORDER BY id DESC LIMIT 15').all(contest.id);
    // Pista dell'ultimo premio erogato dalla macchina (lampeggia nel disegno della dashboard).
    lastSlot =
      db
        .prepare("SELECT slot_code FROM plays WHERE contest_id = ? AND result = 'win' AND slot_code IS NOT NULL ORDER BY COALESCE(delivered_at, played_at) DESC, id DESC LIMIT 1")
        .get(contest.id)?.slot_code ?? null;
  }
  const todayHours = contest
    ? db
        .prepare(
          `SELECT CAST(substr(played_at, 12, 2) AS INTEGER) AS hour, SUM(result != 'rejected') AS plays, SUM(result = 'win') AS wins
             FROM plays WHERE contest_id = ? AND substr(played_at, 1, 10) = ? GROUP BY 1`,
        )
        .all(contest.id, dayOf(now))
    : [];
  const th = new Map(todayHours.map((h) => [h.hour, h]));
  return {
    now,
    active: !!active,
    contest,
    stats,
    recent,
    last_slot: lastSlot,
    refill,
    today: Array.from({ length: 24 }, (_, h) => ({ hour: h, plays: th.get(h)?.plays ?? 0, wins: th.get(h)?.wins ?? 0 })),
    contests: db.prepare('SELECT COUNT(*) AS n FROM contests').get().n,
  };
}
