// Zero-dependency apart from streaks.ts and milestones.ts: runs under `node --test`. What the files of one upload changed for the
// creator, from the version history the per-import change view is computed from, so nothing extra is read.
import { milestonePassed } from "./milestones.ts";
import { streakModel, type StreakRecord, type StreakRow } from "./streaks.ts";

type ReceiptRow = { order_id: string | null; status: string; estimated_commission: number; final_received: number | null; order_date: string | null };
type ReceiptVersion = { batchId: string; row: ReceiptRow };

export type ImportReceipt = {
  changedLines: number;
  newOrders: number;
  settledOrders: number;
  /** Money received that the newly settled lines added. */
  settledMoney: number;
  /** Net change of actual commission (ineligible lines count as nothing), so it can be negative. */
  commissionChange: number;
  ineligibleOrders: number;
  /** Actual commission those lines had before this upload. */
  ineligibleMoney: number;
  /** Orders whose settled lines this upload put back to pending, and the received money that took off the reports. */
  unsettledOrders: number;
  unsettledMoney: number;
  /** Orders whose ineligible lines this upload put back to pending, and the commission that put back on the reports. */
  reopenedOrders: number;
  reopenedMoney: number;
  /** A best day or month that beats every one there was before this upload; null when it made none. */
  recordDay: Pick<StreakRecord, "period" | "value"> | null;
  recordMonth: Pick<StreakRecord, "period" | "value"> | null;
  /** The highest step of lifetime commission this upload took the total past; null when it passed none. */
  milestone: number | null;
};

const actual = (row: ReceiptRow) => (row.status === "ineligible" ? 0 : row.estimated_commission);
// Sums of the same numbers in another order may differ in the last bits.
const EPSILON = 0.005;

function addDay(days: Map<string, StreakRow>, row: ReceiptRow, from: string, to: string) {
  const period = row.order_date?.slice(0, 10);
  if (!period || period < from || period > to) return;
  const day = days.get(period) ?? { period, orders: 0, actual_commission: 0 };
  days.set(period, { period, orders: day.orders! + 1, actual_commission: day.actual_commission! + actual(row) });
}

/** `history` is every line's versions oldest first; from..to and `accounts` are what the dashboard's records look at. */
export function importReceipt(history: ReadonlyMap<string, readonly ReceiptVersion[]>, batchIds: ReadonlySet<string>, from: string, to: string, accounts?: ReadonlySet<string>): ImportReceipt {
  const touched = new Set<string>();
  const existed = new Set<string>();
  const settled = new Set<string>();
  const ineligible = new Set<string>();
  const unsettled = new Set<string>();
  let unsettledMoney = 0;
  const reopened = new Set<string>();
  let reopenedMoney = 0;
  const daysBefore = new Map<string, StreakRow>();
  const daysAfter = new Map<string, StreakRow>();
  let changedLines = 0;
  let settledMoney = 0;
  let commissionChange = 0;
  let ineligibleMoney = 0;
  let lifetimeBefore = 0;
  let lifetimeAfter = 0;
  for (const [key, versions] of history) {
    const first = versions.findIndex((version) => batchIds.has(version.batchId));
    const account = key.split("|")[0];
    const order = `${account}|${versions[0].row.order_id}`;
    const shown = versions[versions.length - 1];
    const after = shown.row;
    let before: ReceiptRow | undefined = after;
    // Only a line whose shown version is the upload's changed on screen: a newer import may still win over it (an undone
    // file imported again keeps its old place).
    const changed = first >= 0 && batchIds.has(shown.batchId);
    if (!changed || first !== 0) existed.add(order);
    if (changed) {
      before = versions[first - 1]?.row;
      changedLines += 1;
      touched.add(order);
      commissionChange += actual(after) - (before ? actual(before) : 0);
      if (before && before.status !== "settled" && after.status === "settled") {
        settled.add(order);
        settledMoney += (after.final_received ?? 0) - (before.final_received ?? 0);
      }
      if (before && before.status !== "ineligible" && after.status === "ineligible") {
        ineligible.add(order);
        ineligibleMoney += actual(before);
      }
      if (before?.status === "settled" && after.status === "pending") {
        unsettled.add(order);
        unsettledMoney += (before.final_received ?? 0) - (after.final_received ?? 0);
      }
      if (before?.status === "ineligible" && after.status === "pending") {
        reopened.add(order);
        reopenedMoney += actual(after);
      }
    }
    if (accounts && !accounts.has(account)) continue;
    // Over every imported day, not only from..to: milestones are lifetime.
    lifetimeAfter += actual(after);
    if (before) lifetimeBefore += actual(before);
    addDay(daysAfter, after, from, to);
    if (before) addDay(daysBefore, before, from, to);
  }

  const before = streakModel([...daysBefore.values()]);
  const after = streakModel([...daysAfter.values()]);
  let recordDay: ImportReceipt["recordDay"] = null;
  let recordMonth: ImportReceipt["recordMonth"] = null;
  // With no records before (a first import) everything would be one, so none is claimed.
  if (before.status === "ready" && after.status === "ready") {
    const beats = (now: StreakRecord | null, then: StreakRecord | null) => Boolean(now && then && now.value > then.value + EPSILON);
    if (beats(after.bestCommissionDay, before.bestCommissionDay)) recordDay = { period: after.bestCommissionDay!.period, value: after.bestCommissionDay!.value };
    // The month already holding the record only grows with every daily import: that is not a new record month.
    if (beats(after.bestCommissionMonth, before.bestCommissionMonth) && after.bestCommissionMonth!.period !== before.bestCommissionMonth!.period) {
      recordMonth = { period: after.bestCommissionMonth!.period, value: after.bestCommissionMonth!.value };
    }
  }

  return {
    changedLines,
    newOrders: [...touched].filter((order) => !existed.has(order)).length,
    settledOrders: settled.size,
    settledMoney,
    commissionChange,
    ineligibleOrders: ineligible.size,
    ineligibleMoney,
    unsettledOrders: unsettled.size,
    unsettledMoney,
    reopenedOrders: reopened.size,
    reopenedMoney,
    recordDay,
    recordMonth,
    milestone: milestonePassed(lifetimeBefore, lifetimeAfter),
  };
}

/** `rows` is every day of the twelve months with its import coverage: a month imported in part cannot be beaten. */
export function confirmRecordMonth(receipt: ImportReceipt, rows: readonly StreakRow[]): ImportReceipt {
  const model = streakModel(rows);
  const best = model.status === "ready" ? model.bestCommissionMonth : null;
  return best?.isNew && best.period === receipt.recordMonth?.period ? receipt : { ...receipt, recordMonth: null };
}
