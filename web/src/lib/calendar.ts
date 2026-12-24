// Zero-dependency: runs under `node --test`. The year of days behind the commission calendar, built from the
// day rows the streaks card already loads. Dates are "YYYY-MM-DD" days in Vietnam time, so plain UTC arithmetic.
// Idea: the calendar report of Actual Budget (MIT); written from scratch.

export type CalendarRow = { period: string; orders: number | null; actual_commission: number | null; coverage?: string };

export type CalendarDay = {
  date: string;
  /** null: never imported (or not yet reported); 0: imported with no commission; 1..5: quantile step. */
  level: number | null;
  commission: number | null;
  orders: number | null;
  partial: boolean;
};

export const CALENDAR_LEVELS = 5;

const DAY_MS = 86_400_000;
const toMs = (date: string) => Date.parse(`${date}T00:00:00Z`);
const toDate = (ms: number) => new Date(ms).toISOString().slice(0, 10);

export const addDays = (date: string, days: number) => toDate(toMs(date) + days * DAY_MS);

/** 0 = Monday ... 6 = Sunday. */
export const weekdayIndex = (date: string) => (new Date(toMs(date)).getUTCDay() + 6) % 7;

/**
 * The step of each positive value by its rank, so one record day does not flatten the others: the highest
 * value is always the top step, equal values share a step.
 */
export function quantileLevel(values: readonly number[]) {
  const sorted = values.filter((value) => value > 0).sort((a, b) => a - b);
  return (value: number) => {
    if (value <= 0) return 0;
    let atMost = sorted.length;
    while (atMost > 0 && sorted[atMost - 1] > value) atMost -= 1;
    return Math.max(1, Math.ceil((CALENDAR_LEVELS * atMost) / sorted.length));
  };
}

/** The first of the month the data starts in, so a young workspace is not mostly empty squares; `earliest`..`latest` bound it. */
export function calendarStart(rows: readonly CalendarRow[], earliest: string, latest: string) {
  const first = rows.reduce((min, row) => (row.actual_commission !== null && row.period < min ? row.period : min), latest);
  const month = `${first.slice(0, 7)}-01`;
  return month < earliest ? earliest : month;
}

/** Every day of start..today in Monday-first week columns; slots outside the range are null. */
export function commissionCalendar(rows: readonly CalendarRow[], start: string, today: string) {
  const byDay = new Map(rows.map((row) => [row.period, row]));
  const inRange = rows.filter((row) => row.period >= start && row.period <= today);
  const level = quantileLevel(inRange.map((row) => row.actual_commission ?? 0));
  const totals = { commission: 0, orders: 0, orderDays: 0, notImported: 0 };
  const weeks: (CalendarDay | null)[][] = [];
  for (let date = addDays(start, -weekdayIndex(start)); date <= today; date = addDays(date, 1)) {
    if (weekdayIndex(date) === 0) weeks.push([null, null, null, null, null, null, null]);
    if (date < start) continue;
    const row = byDay.get(date);
    const commission = row?.actual_commission ?? null;
    const orders = row?.orders ?? null;
    if (commission === null) {
      // Today is not over, so having no rows yet says nothing about imports.
      if (date !== today) totals.notImported += 1;
    } else {
      totals.commission += commission;
      totals.orders += orders ?? 0;
      if (orders) totals.orderDays += 1;
    }
    weeks[weeks.length - 1][weekdayIndex(date)] = {
      date,
      level: commission === null ? null : level(commission),
      commission,
      orders,
      partial: row?.coverage === "partial",
    };
  }
  return { weeks, totals };
}

/** How many week columns of at least `cell` px fit in `width`, never more than there are. */
export function weeksThatFit(width: number, total: number, cell: number, gap: number) {
  return Math.min(total, Math.max(1, Math.floor((width + gap) / (cell + gap))));
}

const STEPS: Record<string, number> = { ArrowUp: -1, ArrowDown: 1, ArrowLeft: -7, ArrowRight: 7 };

/** The day an arrow, Home or End key moves to inside first..last; null for any other key. */
export function moveDay(date: string, key: string, first: string, last: string) {
  if (key === "Home") return first;
  if (key === "End") return last;
  if (!(key in STEPS)) return null;
  const next = addDays(date, STEPS[key]);
  return next < first || next > last ? date : next;
}
