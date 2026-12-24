import assert from "node:assert/strict";
import test from "node:test";
import { row } from "./engine-testkit.mjs";
import { buildReportModel } from "./report-model.ts";
import { sampleEarnings, videoKey } from "./sample-earnings.ts";

test("a video's orders and commission leave refused lines out, and an unknown video is absent instead of zero", () => {
  const line = (key, content_id, status, estimated_commission, account = "A") => row(`${account}|${key}`, 0, { content_id, status, estimated_commission, order_date: "2026-12-10 09:00:00" });
  const rows = [
    line("O-1|S-1", "V1", "settled", 100), line("O-1|S-2", "V1", "pending", 30), line("O-2|S-1", "V1", "pending", 50),
    line("O-3|S-1", "V1", "ineligible", 900), line("O-4|S-1", "V2", "ineligible", 900), line("O-5|S-1", "V3", "settled", 7), line("O-6|S-1", null, "settled", 5), line("O-7|S-1", "V1", "unknown", 11),
  ];
  const meta = { id: "b", account: "A", filename: "x.xlsx", order: 1, stats: { inserted: 0, updated: 0, unchanged: 0, rejected: 0 }, uploadedByLabel: "" };
  // The same file once imported under an account that is archived now.
  const old = { id: "c", order: 2, rows: [line("O-1|S-1", "V1", "settled", 100, "OLD")] };
  const model = buildReportModel({ batches: [{ id: "b", order: 1, rows }, old] }, [meta, { ...meta, id: "c", account: "OLD", order: 2 }],
    { accounts: { A: { displayName: "A", displayOrder: 0, active: true }, OLD: { displayName: "Old", displayOrder: 1, active: false } }, targets: {} });
  assert.deepEqual(sampleEarnings(model, ["V1", "V2", "missing"].map((id) => videoKey("A", id))), {
    "A|V1": { orders: 3, settled_commission: 100, pending_commission: 80, unknown_lines: 1 },
    "A|V2": { orders: 0, settled_commission: 0, pending_commission: 0, unknown_lines: 0 },
  });
});
