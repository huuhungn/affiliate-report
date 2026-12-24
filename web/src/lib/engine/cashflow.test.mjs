import assert from "node:assert/strict";
import test from "node:test";
import { cashflow } from "./cashflow.ts";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} };
function model(byAccount) {
  const batches = Object.entries(byAccount).map(([account, lines], index) => ({ id: `b${index}`, order: index + 1, rows: lines.map((line, at) => row(`${account}|O-${at}|S-1`, 0, line)) }));
  const metas = Object.keys(byAccount).map((account, index) => ({ id: `b${index}`, account, filename: "x.xlsx", order: index + 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }));
  return buildReportModel({ batches }, metas, settings);
}
const paid = (order, settlement, final_received) => ({ status: "settled", order_date: `${order} 09:00:00`, settlement_date: settlement && `${settlement} 10:00:00`, final_received });

const lines = {
  A: [paid("2026-11-30", "2026-12-05", 100), paid("2026-11-02", "2026-11-20", 40), paid("2026-12-01", "2026-12-16", -10), paid("2026-11-03", null, 7),
    { status: "pending", order_date: "2026-12-20 09:00:00", settlement_date: null, final_received: null },
    { status: "ineligible", order_date: "2026-11-05 09:00:00", settlement_date: "2026-11-25 09:00:00", final_received: 0 }],
  B: [paid("2026-11-10", "2026-12-01", 1000)],
};

test("money counts in the month it was settled, whatever the order day; undated lines stay apart", () => {
  const all = cashflow(model(lines), null);
  assert.deepEqual(all.months, [{ month: "2026-12", lines: 3, received: 1090 }, { month: "2026-11", lines: 1, received: 40 }]);
  assert.deepEqual(all.undated, { lines: 1, received: 7 });
});

test("the account filter applies, and nothing settled gives no month", () => {
  assert.deepEqual(cashflow(model(lines), ["A"]).months.map((month) => month.received), [90, 40]);
  assert.deepEqual(cashflow(model({ A: [lines.A[4]] }), null), { months: [], undated: { lines: 0, received: 0 } });
});
