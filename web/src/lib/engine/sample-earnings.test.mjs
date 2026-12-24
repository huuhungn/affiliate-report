import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";
import { sampleEarnings } from "./sample-earnings.ts";

test("a video's orders and commission leave refused lines out, and an unknown video is absent instead of zero", () => {
  const line = (key, content_id, status, estimated_commission) => row(`A|${key}`, 0, { content_id, status, estimated_commission, order_date: "2026-12-10 09:00:00" });
  const rows = [
    line("O-1|S-1", "V1", "settled", 100), line("O-1|S-2", "V1", "pending", 30), line("O-2|S-1", "V1", "pending", 50),
    line("O-3|S-1", "V1", "ineligible", 900), line("O-4|S-1", "V2", "ineligible", 900), line("O-5|S-1", "V3", "settled", 7), line("O-6|S-1", null, "settled", 5),
  ];
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  const model = buildReportModel({ batches: [{ id: "b", order: 1, rows }] }, [meta], { accounts: { A: { displayName: "A", displayOrder: 0, active: true } }, targets: {} });
  assert.deepEqual(sampleEarnings(model, ["V1", "V2", "missing"]), {
    V1: { orders: 2, settled_commission: 100, pending_commission: 80 },
    V2: { orders: 0, settled_commission: 0, pending_commission: 0 },
  });
});
