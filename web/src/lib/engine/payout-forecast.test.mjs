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
const history = Array.from({ length: MIN_SETTLED_LINES }, (_, index) => settled(50 + index, 15));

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
  const old = payoutForecast(model({ A: [...history, ...Array.from({ length: 20 }, () => cancelled(60)), pending(10)] }), null, TODAY);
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

test("a slow but normal order stays in the first window; only one slower than nine of ten counts as late", () => {
  // Delays 7..30 days, evenly spread: median 19, nine of ten within 28.
  const spread = Array.from({ length: 48 }, (_, index) => settled(50 + index, 7 + (index % 24)));
  const forecast = payoutForecast(model({ A: [...spread, pending(20), pending(28), pending(29)] }), null, TODAY);
  assert.deepEqual([forecast.lag_days, forecast.windows[0].lines, forecast.late.lines], [19, 2, 1]);
});

test("each account keeps its own pace, and only mature history of the last 180 days counts", () => {
  const slow = Array.from({ length: MIN_SETTLED_LINES }, (_, index) => settled(60 + index, 30));
  const two = payoutForecast(model({ A: [...history, pending(10)], B: [...slow, pending(10)] }), null, TODAY);
  assert.deepEqual(two.windows.map((window) => window.lines), [1, 0, 1, 0]);
  for (const age of [20, 200]) {
    const unusable = Array.from({ length: MIN_SETTLED_LINES }, () => settled(age, 7));
    assert.equal(payoutForecast(model({ A: [...unusable, pending(10)] }), null, TODAY).lag_days, null, `orders ${age} days old`);
  }
});

test("settled lines without a paid amount never turn into a forecast of zero", () => {
  const unknown = Array.from({ length: 40 }, (_, index) => settled(50 + index, 15, null));
  const forecast = payoutForecast(model({ A: [...unknown, { status: "ineligible", order_date: at(addDays(TODAY, -60)) }, pending(10)] }), null, TODAY);
  assert.deepEqual([forecast.lag_days, forecast.unknown_lines], [null, 1]);
});

test("what TikTok withholds is read from the newest settlements, not from the old orders the cancellations come from", () => {
  // Old orders were paid in full; the ones settled in the last days arrive with a tenth kept back.
  const old = Array.from({ length: 40 }, (_, index) => settled(60 + index, 15, 100));
  const taxed = Array.from({ length: MIN_SETTLED_LINES }, (_, index) => settled(18 + (index % 5), 15, 90));
  const cancelled = Array.from({ length: 10 }, () => ({ status: "ineligible", order_date: at(addDays(TODAY, -70)) }));
  const before = payoutForecast(model({ A: [...old, ...cancelled, pending(10)] }), null, TODAY);
  assert.deepEqual([Math.round(before.expected_commission), before.withheld_share], [80, 0]);
  const after = payoutForecast(model({ A: [...old, ...cancelled, ...taxed, pending(10)] }), null, TODAY);
  assert.deepEqual([Math.round(after.expected_commission), Math.round(after.withheld_share * 100)], [72, 10]);
});

test("an account with few or no new settlements takes the deduction from the newest ones of all accounts", () => {
  const old = Array.from({ length: 40 }, (_, index) => settled(60 + index, 15, 100));
  const taxed = (count) => Array.from({ length: count }, (_, index) => settled(18 + (index % 5), 15, 90));
  const few = payoutForecast(model({ A: [...old, ...taxed(8), pending(10)] }), null, TODAY);
  assert.deepEqual([Math.round(few.expected_commission), Math.round(few.withheld_share * 100)], [90, 10]);
  // B was last paid before the deduction began.
  for (const accounts of [null, ["B"]]) {
    const stale = payoutForecast(model({ A: [...old, ...taxed(40)], B: [...old, pending(10)] }), accounts, TODAY);
    assert.deepEqual([Math.round(stale.expected_commission), Math.round(stale.withheld_share * 100)], [90, 10]);
  }
});

test("a refunded line counts as lost once, not as money withheld too", () => {
  const back = Array.from({ length: 20 }, (_, index) => ({ ...settled(50 + index, 15, 0), units_sold: 1, units_refunded: 1 }));
  const full = Array.from({ length: 20 }, (_, index) => settled(50 + index, 15, 100));
  const forecast = payoutForecast(model({ A: [...full, ...back, pending(10)] }), null, TODAY);
  assert.deepEqual([Math.round(forecast.expected_commission), forecast.withheld_share], [50, 0]);
});
