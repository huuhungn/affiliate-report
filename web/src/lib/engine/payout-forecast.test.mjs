import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { MIN_SETTLED_LINES, payoutForecast } from "./payout-forecast.ts";
import { addDays, buildReportModel } from "./report-model.ts";

const TODAY = "2026-12-24";
const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} };

function model(byAccount) {
  const batches = Object.entries(byAccount).map(([account, lines], index) => ({
    id: `b${index}`, order: index + 1,
    rows: lines.map((line, at) => row(`${account}|O-${at}|S-1`, 0, { settlement_date: null, final_received: null, estimated_commission: 100, ...line })),
  }));
  const metas = Object.keys(byAccount).map((account, index) => ({ id: `b${index}`, account, filename: "x.xlsx", order: index + 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }));
  return buildReportModel({ batches }, metas, settings);
}
const at = (day) => `${day} 09:00:00`;
/** Ordered `age` days ago, paid `lag` days later. */
const settled = (age, lag, received = 80) => ({ status: "settled", order_date: at(addDays(TODAY, -age)), settlement_date: at(addDays(TODAY, lag - age)), final_received: received });
const pending = (age, estimated_commission = 100) => ({ status: "pending", order_date: at(addDays(TODAY, -age)), estimated_commission });
const history = Array.from({ length: MIN_SETTLED_LINES }, (_, index) => settled(40 + index, 15));

test("pending commission lands in the window its account's usual delay points at, scaled by what was really paid", () => {
  const forecast = payoutForecast(model({ A: [...history, pending(10), pending(3, 200), pending(15), pending(20)] }), null, TODAY);
  assert.equal(forecast.lag_days, 15);
  assert.deepEqual([forecast.pending_lines, forecast.pending_commission, forecast.unknown_lines], [4, 500, 0]);
  // 80 paid per 100 estimated: due in 5 days, in 12 days, today, and 5 days ago.
  assert.deepEqual(forecast.windows.map((window) => [window.from, window.to, window.lines, Math.round(window.expected)]), [[0, 7, 2, 160], [8, 14, 1, 160], [15, 30, 0, 0], [31, null, 0, 0]]);
  assert.deepEqual([forecast.late.lines, Math.round(forecast.late.expected), Math.round(forecast.expected_commission)], [1, 80, 400]);
});

test("cancelled orders lower the share, but not the fresh ones whose siblings are still undecided", () => {
  const cancelled = (age) => ({ status: "ineligible", order_date: at(addDays(TODAY, -age)) });
  const old = payoutForecast(model({ A: [...history, ...Array.from({ length: 20 }, () => cancelled(45)), pending(10)] }), null, TODAY);
  assert.equal(Math.round(old.expected_commission), 40);
  const fresh = payoutForecast(model({ A: [...history, ...Array.from({ length: 20 }, () => cancelled(2)), pending(10)] }), null, TODAY);
  assert.equal(Math.round(fresh.expected_commission), 80);
});

test("an account with little history borrows the shared pace; without any history nothing is promised", () => {
  const shared = payoutForecast(model({ A: history, B: [pending(10)] }), null, TODAY);
  assert.deepEqual([shared.windows[0].lines, shared.unknown_lines], [1, 0]);
  const alone = payoutForecast(model({ A: history, B: [pending(10)] }), ["B"], TODAY);
  assert.deepEqual([alone.lag_days, alone.expected_commission, alone.unknown_lines, alone.pending_commission], [null, 0, 1, 100]);
});
