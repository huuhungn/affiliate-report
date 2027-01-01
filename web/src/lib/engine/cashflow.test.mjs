import assert from "node:assert/strict";
import test from "node:test";
import { cashflow, incomeSheet } from "./cashflow.ts";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";

const settings = { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, B: { displayName: "B", displayOrder: 1, active: true } }, targets: {} };
function model(byAccount) {
  const batches = Object.entries(byAccount).map(([account, lines], index) => ({ id: `b${index}`, order: index + 1, rows: lines.map((line, at) => row(`${account}|O-${at}|S-1`, 0, line)) }));
  const metas = Object.keys(byAccount).map((account, index) => ({ id: `b${index}`, account, filename: "x.xlsx", order: index + 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" }));
  return buildReportModel({ batches }, metas, settings);
}
const paid = (order, settlement, final_received, extra = {}) => ({ status: "settled", order_date: `${order} 09:00:00`, settlement_date: settlement && `${settlement} 10:00:00`, estimated_commission: final_received, final_received, ...extra });

const lines = {
  A: [paid("2026-11-30", "2026-12-05", 100), paid("2026-11-02", "2026-11-20", 40), paid("2026-12-01", "2026-12-16", -10), paid("2026-11-03", null, 7),
    { status: "pending", order_date: "2026-12-20 09:00:00", settlement_date: null, final_received: null },
    { status: "ineligible", order_date: "2026-11-05 09:00:00", settlement_date: "2026-11-25 09:00:00", final_received: 0 }],
  B: [paid("2026-11-10", "2026-12-01", 1000)],
};

test("money counts in the month it was settled, whatever the order day; undated lines stay apart", () => {
  const all = cashflow(model(lines), null);
  assert.deepEqual(all.months, [{ month: "2026-12", lines: 3, commission: 1090, received: 1090 }, { month: "2026-11", lines: 1, commission: 40, received: 40 }]);
  assert.deepEqual(all.undated, { lines: 1, commission: 7, received: 7 });
});

test("the account filter applies, and nothing settled gives no month", () => {
  assert.deepEqual(cashflow(model(lines), ["A"]).months.map((month) => month.received), [90, 40]);
  assert.deepEqual(cashflow(model({ A: [lines.A[4]] }), null), { months: [], undated: { lines: 0, commission: 0, received: 0 } });
});

test("the commission beside the money received shows what was withheld, without the refunded lines", () => {
  const taxed = [paid("2026-12-08", "2026-12-20", 90, { estimated_commission: 100 }), paid("2026-12-08", "2026-12-21", 0, { estimated_commission: 500, units_sold: 1, units_refunded: 1 })];
  assert.deepEqual(cashflow(model({ A: taxed }), null).months, [{ month: "2026-12", lines: 2, commission: 100, received: 90 }]);
});

test("a year's income lists every settlement month per account and closes with the sum", () => {
  const sheet = incomeSheet(model({ ...lines, B: [paid("2026-12-10", "2026-12-28", 900, { estimated_commission: 1000 }), paid("2026-12-20", "2027-01-04", 5)] }), ["A", "B"], "2026");
  assert.deepEqual(sheet.rows, [["2026-11", "A", 1, 40, 0, 40], ["2026-12", "A", 2, 90, 0, 90], ["2026-12", "B", 1, 1000, 100, 900], ["Cả năm 2026", "", 4, 1130, 100, 1030],
    ["Thiếu ngày quyết toán, chưa cộng", "A", 1, 7, 0, 7]]);
  assert.equal(sheet.footerRows, 2);
  assert.equal(sheet.columns.length, sheet.rows[0].length);
});
