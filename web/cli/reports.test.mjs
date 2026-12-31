import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { after } from "node:test";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";

import { appAnalytics } from "../src/lib/engine/app-analytics.ts";
import { row } from "../src/lib/engine/engine-testkit.mjs";
import { findBackup, readBackup, report, REPORTS } from "./reports.mjs";

const NOW = Date.parse("2026-12-20T05:00:00Z"); // noon in Vietnam
const folder = mkdtempSync(join(tmpdir(), "affiliate-cli-"));
after(() => rmSync(folder, { recursive: true, force: true }));

const line = (n, extra = {}) => row(`A|O-${n}|S`, 0, { status: "settled", product_id: "P1", product_name: "Lamp", shop_id: "1", shop_name: "Home", content_id: "V1", content_type: "Video", order_date: "2026-12-10 10:00:00", gmv: 1000, estimated_commission: 100, final_received: 90, ...extra });
const ROWS = [
  line(1),
  line(2, { status: "pending", estimated_commission: 200, final_received: null }),
  line(3, { status: "ineligible", estimated_commission: 999, final_received: 0 }),
  line(4, { product_id: "P2", product_name: "Fan", estimated_commission: 50 }),
  line(5, { order_date: "2026-11-10 10:00:00", estimated_commission: 70 }),
];
const sample = (id, extra) => ({ t: "sample", id: `00000000-0000-4000-8000-00000000000${id}`, account: "A", productName: `Sample ${id}`, deadlineAt: NOW + 86_400_000 * id, status: "todo", extended: false, videoUrl: null, note: "private", postedAt: null, createdAt: 1, clientUpdatedAt: 1, ...extra });
const SAMPLES = [sample(3), sample(1), sample(2, { status: "posted", postedAt: NOW }), sample(4, { status: "deleted" }), sample(5, { account: "OLD" })];

function backup(name, rows = ROWS, header = {}, targetOf = "A") {
  const account = (code, active) => ({ t: "account", code, displayName: code, active, displayOrder: 0, createdAt: 1 });
  const batch = { t: "batch", id: "b", account: "A", fileSha: "f", filename: "affiliate_orders.xlsx", importedAt: NOW, order: NOW, state: "committed", uploadedBy: { deviceId: "d", label: null }, stats: { inserted: rows.length, updated: 0, unchanged: 0, rejected: 0 }, rows };
  const lines = [
    { t: "header", schema: 1, source: "cloud", appVersion: "web", createdAt: "2026-12-20T04:00:00.000Z", device: { id: null, name: null }, counts: { accounts: 2, targets: 1, views: 0, batches: 1, rawRows: rows.length, samples: { todo: 3, posted: 1, total: SAMPLES.length } }, ...header },
    account("A", true), account("OLD", false), { t: "target", account: targetOf, month: "2026-12", value: 100, at: 1 }, ...SAMPLES, batch,
  ];
  const path = join(folder, name);
  writeFileSync(path, lines.map((item) => JSON.stringify(item)).join("\n"));
  return path;
}
const file = backup("affiliate-report-backup-2026-12-20.ndjson");
const ask = (name, args = {}) => report(name, args, { file, now: NOW });

test("a report covers this month by default, leaves refused commission out and says how old its data is", () => {
  const { backup_created_at, result } = ask("summary");
  assert.equal(backup_created_at, "2026-12-20T04:00:00.000Z");
  assert.deepEqual([result.start, result.end, result.summary.orders, result.summary.actual_commission], ["2026-12-01", "2026-12-31", 4, 350]);
  assert.deepEqual(result.accounts.map((item) => [item.account, item.actual_commission]), [["A", 350]]);
});

test("without options the answer is the dashboard's own: whole month, and the only account's target", () => {
  const { target } = ask("summary").result;
  const { model } = readBackup(readFileSync(file, "utf8"));
  assert.deepEqual(target, appAnalytics(model, { account: ["A"], start: "2026-12-01", end: "2026-12-31" }, NOW).target);
  assert.deepEqual([target.monthly_target, target.actual_commission, target.remaining], [3100, 350, 2750]);
});

test("days without an import are named, and a race without days has no amount", () => {
  const later = Date.parse("2027-01-20T05:00:00Z");
  const { result } = report("summary", {}, { file, now: later });
  assert.equal(result.summary.orders, 0);
  assert.deepEqual([result.missing_imports.all, result.last_imports[0].latest_order_date], [true, "2026-12-10"]);
  assert.equal(report("race", {}, { file, now: later }).result.so_far, null);
});

test("a long period is grouped, a reversed one refused", () => {
  assert.ok(ask("daily", { start: "2026-01-01", end: "2026-12-31" }).result.length < 60);
  assert.ok(ask("daily", { start: "2024-01-01", end: "2026-12-31" }).result.length < 40);
  for (const name of ["summary", "daily", "top", "orders"]) assert.throws(() => ask(name, { start: "2026-12-10", end: "2026-12-01" }), /start must not be after end/);
});

test("deadlines are told and judged in Vietnam time", () => {
  assert.deepEqual(ask("samples").result.map((item) => item.deadline)[0], "2026-12-21T12:00:00+07:00");
  assert.equal(new Date(NOW).getHours(), 12);
});

test("an end day alone means the month it is in", () => {
  assert.equal(ask("summary", { end: "2026-11-30" }).result.summary.actual_commission, 70);
});

test("ranking, orders and samples answer in the order they promise", () => {
  assert.deepEqual(ask("top").result.map((item) => [item.label, item.actual_commission]), [["Lamp", 300], ["Fan", 50]]);
  assert.equal(ask("top", { limit: 1 }).result.length, 1);
  assert.deepEqual([ask("orders", { search: "fan" }).result.total, ask("orders", { status: "pending" }).result.total], [1, 1]);
  assert.deepEqual(ask("samples").result.map((item) => [item.product, item.urgency]), [["Sample 1", "urgent"], ["Sample 3", "urgent"], ["Sample 5", "soon"]]);
  assert.deepEqual([["A"], ["old"], []].map((accounts) => ask("samples", { accounts }).result.length), [2, 1, 3]);
  assert.deepEqual(ask("samples", { status: "returned" }).result.map((item) => item.product), ["Sample 2"]);
  assert.ok(!JSON.stringify(ask("samples")).includes("private"), "notes stay out");
});

test("every report answers with plain JSON, also for a backup without orders", () => {
  const empty = backup("empty.ndjson", []);
  for (const path of [file, empty]) for (const name of Object.keys(REPORTS)) assert.ok(JSON.stringify(report(name, {}, { file: path, now: NOW })), name);
});

test("a wrong account, option or file is refused, never answered with other figures", () => {
  assert.throws(() => ask("summary", { accounts: ["NOBODY"] }), /Account access denied/);
  assert.throws(() => ask("samples", { accounts: ["NOBODY"] }), /Unknown account/);
  assert.throws(() => report("info", {}, { file: backup("proto.ndjson", ROWS, {}, "__proto__") }), /account code/);
  assert.equal({}["2026-12"], undefined);
  assert.throws(() => ask("film-next", { start: "2026-12-01" }), /start/);
  assert.throws(() => ask("top", { limit: 0 }), /limit/);
  assert.throws(() => report("info", {}, { file: backup("legacy.ndjson", ROWS, { source: "legacy", fingerprint: "x" }) }));
});

test("the newest backup is found, and one that changed is read again", () => {
  const older = backup("affiliate-report-backup-2026-12-21.ndjson");
  utimesSync(older, 1, 1);
  assert.equal(findBackup(undefined, folder), file);
  assert.throws(() => findBackup(undefined, join(folder, "none")), /No backup found/);
  const path = backup("changing.ndjson");
  assert.equal(report("info", {}, { file: path }).result.order_lines, 5);
  backup("changing.ndjson", ROWS.slice(0, 2));
  assert.equal(report("info", {}, { file: path }).result.order_lines, 2);
});

const CLI = fileURLToPath(new URL("affiliate.mjs", import.meta.url));

test("the command prints JSON on request and fails with a message and exit code 1", () => {
  const args = ["--start", "2026-12-01", "--end", "2026-12-31", "--file", file];
  assert.equal(JSON.parse(execFileSync(process.execPath, [CLI, "top", "--limit", "1", "--json", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] })).result[0].label, "Lamp");
  assert.match(execFileSync(process.execPath, [CLI, "summary", ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }), /actual_commission: 350/);
  for (const wrong of [["nothing"], ["top", "--limit", "x"], ["constructor"], ["mcp", "--account", "A"], ["mcp", "extra"]]) {
    const run = spawnSync(process.execPath, [CLI, ...wrong, "--file", file], { encoding: "utf8" });
    assert.equal(run.status, 1, wrong.join(" "));
    assert.equal(run.stdout, "");
  }
});

for (const mode of ["legacy", "auto"]) {
  test(`an AI app reads the same figures over MCP (${mode} protocol)`, async () => {
    const gone = backup(`gone-${mode}.ndjson`);
    const client = new Client({ name: "test", version: "1" }, { versionNegotiation: { mode } });
    await client.connect(new StdioClientTransport({ command: process.execPath, args: [CLI, "mcp", "--file", gone], stderr: "ignore" }));
    try {
      const { tools } = await client.listTools();
      assert.deepEqual(tools.map((tool) => tool.name).sort(), Object.keys(REPORTS).map((name) => name.replace("-", "_")).sort());
      assert.ok(tools.every((tool) => tool.annotations.readOnlyHint));
      const answer = await client.callTool({ name: "summary", arguments: { start: "2026-12-01", end: "2026-12-31" } });
      assert.equal(JSON.parse(answer.content[0].text).result.summary.actual_commission, 350);
      assert.equal((await client.callTool({ name: "summary", arguments: { accounts: ["NOBODY"] } })).isError, true);
      rmSync(gone);
      const failed = await client.callTool({ name: "info", arguments: {} });
      assert.equal(failed.isError, true);
      assert.ok(!failed.content[0].text.includes("affiliate-cli-"), "no local path");
    } finally {
      await client.close();
    }
  });
}
