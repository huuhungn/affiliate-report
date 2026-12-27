// The product whose commission rate dropped. Not part of the Python oracle, so it sits beside the analytics answer.
import { addDays, filterLines, median, type Line, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";

/** Orders needed at the new rate, and before it. */
const MIN_ORDERS = 5;
/** The new rate is at least this share below the old one. */
const MIN_DROP = 0.15;
/** Two lines within this share of each other have the same rate: commission is in whole dong. */
const SAME = 0.02;
/** A drop older than this is no longer news. */
const FRESH_DAYS = 30;

const rate = (line: Line) => line.estimated_commission / line.gmv;
const orders = (lines: readonly Line[]) => new Set(lines.map((line) => line.order_no)).size;
const at = (lines: readonly Line[], value: number) => lines.filter((line) => Math.abs(rate(line) / value - 1) <= SAME);

/**
 * The lines of one product, oldest first, end in a run at a clearly lower rate than the lines just before it.
 *
 * A stored line has no rate, only its estimated commission and GMV. A voucher shrinks the base the commission is
 * counted on but not the GMV, so single lines read too low: the best of the newest lines is the rate, and a drop
 * counts only when enough orders and at least half of the run share it. One voucher on every new order, or the end of
 * a bonus, still looks like a drop, so the alert names those causes too.
 */
function dropAtEnd(lines: readonly Line[]) {
  if (lines.length < 2 * MIN_ORDERS) return null;
  const now = Math.max(...lines.slice(-MIN_ORDERS).map(rate));
  let from = lines.length - MIN_ORDERS;
  while (from > 0 && rate(lines[from - 1]) <= now * (1 + SAME)) from--;
  // The run starts at its first line with the new rate, not at a voucher line just before it.
  while (rate(lines[from]) < now * (1 - SAME)) from++;
  const run = lines.slice(from);
  const before = lines.slice(Math.max(0, from - 2 * MIN_ORDERS), from);
  if (orders(before) < MIN_ORDERS) return null;
  const old = median(before.map(rate));
  const same = at(run, now);
  if (now > old * (1 - MIN_DROP) || orders(same) < MIN_ORDERS || same.length < run.length / 2 || at(before, old).length < before.length / 2) return null;
  return { now, old, run };
}

/**
 * The recent drop that costs the most, among products still selling in the period. Only lines of one account, order
 * type and commission type are compared: a shop-ads order pays another rate than a normal one. The older orders may be
 * from before the period, but a period that ends before the newest order gets no answer: the rate may have moved since.
 */
export function rateCut(model: ReportModel, request: Request) {
  const { query } = scope(model, request);
  if (query.statuses?.length) return null;
  const groups = new Map<string, Line[]>();
  let newest = "";
  for (const line of filterLines(model.lines, { ...query, start: null, end: null })) {
    if (line.day !== null && line.day > newest) newest = line.day;
    if (!line.product_id || !line.order_date || line.gmv <= 0 || line.estimated_commission <= 0) continue;
    const key = JSON.stringify([line.account, line.product_id, line.order_type, line.commission_type]);
    const group = groups.get(key);
    if (group) group.push(line);
    else groups.set(key, [line]);
  }
  if (!newest || (query.end && query.end < newest)) return null;
  const oldest = addDays(newest, -FRESH_DAYS);
  let worst: { id: string; label: string; account: string; order_type: string | null; old_rate: number; new_rate: number; since: string; orders: number } | null = null;
  let most = 0;
  for (const lines of groups.values()) {
    lines.sort((a, b) => (a.order_date! < b.order_date! ? -1 : a.order_date! > b.order_date! ? 1 : 0));
    const last = lines[lines.length - 1];
    if (query.start && last.day! < query.start) continue;
    const drop = dropAtEnd(lines);
    if (!drop || drop.run[0].day! < oldest) continue;
    const lost = (drop.old - drop.now) * drop.run.reduce((sum, line) => sum + line.gmv, 0);
    if (lost <= most) continue;
    most = lost;
    worst = { id: last.product_id!, label: last.product_name || last.product_id!, account: last.account, order_type: last.order_type, old_rate: drop.old, new_rate: drop.now, since: drop.run[0].day!, orders: orders(drop.run) };
  }
  return worst;
}
