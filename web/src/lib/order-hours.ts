// Zero-dependency: runs under `node --test` (AGENTS.md, format.ts). The counts come from the API
// (reports.order_hours); this file only maps them to labels and color steps.

import { amountsHidden, HIDDEN_AMOUNT } from "./hide-amounts.ts";

export type OrderHoursMetric = "orders" | "actual_commission";
export type OrderHoursValues = Record<OrderHoursMetric, number>;

/** Monday first, as the API numbers weekdays (0 = Monday). */
export const WEEKDAYS = ["Thứ Hai", "Thứ Ba", "Thứ Tư", "Thứ Năm", "Thứ Sáu", "Thứ Bảy", "Chủ Nhật"];
export const WEEKDAYS_SHORT = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];

/** The steps of the sequential scale; 0 is kept for "nothing here" so it never looks like a small value. */
export const HEAT_STEPS = 5;

export function heatLevel(value: number, max: number) {
  if (!(value > 0) || !(max > 0)) return 0;
  return Math.min(HEAT_STEPS, Math.max(1, Math.ceil((value / max) * HEAT_STEPS)));
}

/** One money unit for the whole grid, so cells compare at a glance: thousands, or millions once a cell reaches 10 million. */
export function moneyUnit(values: readonly number[]) {
  const largest = Math.max(0, ...values.map(Math.abs));
  return largest >= 10_000_000 ? { divisor: 1_000_000, label: "triệu ₫" } : { divisor: 1_000, label: "nghìn ₫" };
}

/** A cell's money in the grid unit: one decimal below 10 units, whole numbers above, and "<0,1" for an amount that would round to 0. */
export function moneyInUnit(value: number, divisor: number) {
  if (amountsHidden()) return HIDDEN_AMOUNT;
  const scaled = value / divisor;
  const tenth = (0.1).toLocaleString("vi-VN");
  if (scaled !== 0 && Math.abs(scaled) < 0.05) return scaled > 0 ? `<${tenth}` : `>-${tenth}`;
  return scaled.toLocaleString("vi-VN", { maximumFractionDigits: Math.abs(scaled) < 10 ? 1 : 0 });
}

/**
 * The hour of the day with the most orders over the whole week, the earliest on a tie, with that hour's orders and the
 * orders that have a time at all; null when none has one.
 */
export function bestOrderHour(cells: readonly { hour: number; orders: number }[]) {
  const byHour = Array.from({ length: 24 }, () => 0);
  for (const cell of cells) byHour[cell.hour] += cell.orders;
  const orders = Math.max(...byHour);
  return orders > 0 ? { hour: byHour.indexOf(orders), orders, total: byHour.reduce((sum, value) => sum + value, 0) } : null;
}

/** "20:00–20:59": the hour a cell covers. */
export function hourRange(hour: number) {
  const hh = String(hour).padStart(2, "0");
  return `${hh}:00–${hh}:59`;
}

/** Every cell sharing the highest positive value, in Monday-first order; none when nothing is positive. */
export function peakCells<T extends OrderHoursValues>(cells: readonly T[], metric: OrderHoursMetric): T[] {
  const max = Math.max(0, ...cells.map((cell) => cell[metric]));
  return max > 0 ? cells.filter((cell) => cell[metric] === max) : [];
}
