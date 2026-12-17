import assert from "node:assert/strict";
import test from "node:test";

import { CloudError } from "./sample-model.ts";
import { driftIsZero, firstRowDifference, monthTotals, parsePayload, peerReasons, planSettings, problems, sameJson, sampleFields } from "./migrate-model.ts";

const header = (counts = {}, extra = {}) => ({
  t: "header",
  schema: 1,
  source: "legacy",
  appVersion: "2.9.1",
  createdAt: "2026-12-17T00:00:00Z",
  device: { id: null, name: null },
  counts: { accounts: 0, targets: 0, views: 0, batches: 0, rawRows: 0, samples: { todo: 0, posted: 0, total: 0 }, ...counts },
  ...extra,
});
const summary = { t: "summary", drift: { versionsChecked: 0, versionsDiffer: 0, keysDiffer: 0, keyChanged: 0, orphanVersions: 0 }, undoDelta: { total: 0, d1: 0, unexplained: 0, items: [] } };
const text = (...lines) => lines.map((line) => JSON.stringify(line)).join("\n") + "\n";
const sample = (changes = {}) => ({ t: "sample", id: "00000000-0000-4000-8000-000000000001", account: "A", productName: "Mẫu", deadlineAt: 1, status: "todo", extended: false, videoUrl: null, note: null, postedAt: null, createdAt: 1, clientUpdatedAt: 5, ...changes });

test("a payload is read only when it is whole", () => {
  assert.equal(parsePayload(text(header(), summary)).batches.length, 0);
  assert.throws(() => parsePayload(""), CloudError);
  assert.throws(() => parsePayload(text(header())), /tổng kết/, "a legacy export without its summary was cut");
  assert.throws(() => parsePayload(text(header({ samples: { todo: 1, posted: 0, total: 1 } }), summary)), /không khớp/, "the header counts a sample that never arrived");
  assert.throws(() => parsePayload(text(sample(), header(), summary)), /thiếu dòng đầu/);
  assert.throws(() => parsePayload(`${JSON.stringify(header())}\n{"t":"sam`), /không đọc được/);
  assert.throws(() => parsePayload(text(header(), { t: "mystery" }, summary)), /dòng lạ/);
  assert.throws(() => parsePayload(text({ ...header(), schema: 2 }, summary)), /phiên bản mới hơn/);
});

test("peers block until confirmed; only real exchanges count", () => {
  assert.deepEqual(peerReasons(undefined), []);
  const quiet = { syncPackages: 0, recentSyncPackages: 0, lastSyncAt: null, peerDevices: 0, pairedPhoneBatches: 4, recentPairedBatches: 0, lastPairedAt: null, pairingEnabled: false };
  assert.deepEqual(peerReasons(quiet), [], "a phone that imported long ago does not block");
  assert.equal(peerReasons({ ...quiet, syncPackages: 2, lastSyncAt: "2026-12-01T00:00:00Z" }).length, 1);
  assert.equal(peerReasons({ ...quiet, recentPairedBatches: 1, pairingEnabled: true }).length, 2);
});

test("a sample never loses text to the rules: a link that is not http moves into the note", () => {
  const plain = sampleFields(sample({ status: "posted", postedAt: 9, videoUrl: "https://example.test/v", note: "ghi chú" }));
  assert.deepEqual(plain.adjusted, []);
  assert.equal(plain.fields.postedAt, 9);
  assert.equal(plain.fields.videoUrl, "https://example.test/v");
  const odd = sampleFields(sample({ videoUrl: "javascript:alert(1)", note: "ghi chú" }));
  assert.deepEqual(odd.adjusted, ["videoUrl"]);
  assert.equal(odd.fields.videoUrl, null);
  assert.equal(odd.fields.note, "ghi chú javascript:alert(1)");
  assert.equal(sampleFields(sample({ status: "filmed" })).fields.status, "todo");
  assert.equal(sampleFields(sample({ status: "todo", postedAt: 7 })).fields.postedAt, null, "only a posted sample has a posted time");
  const long = sampleFields(sample({ productName: "x".repeat(300), note: "y".repeat(600) }));
  assert.deepEqual(long.adjusted, ["productName", "note"]);
  assert.equal(sampleFields(sample({ productName: "  " })).fields.productName, "(không tên)");
});

const base = { accounts: [{ t: "account", code: "A", displayName: "Alpha", active: true, displayOrder: 1, createdAt: 3 }], targets: [{ t: "target", account: "A", month: "2026-04", value: 100, at: 4 }], pref: { t: "pref", values: { theme: "dark", updated_at: "2026-01-01T00:00:00Z" } }, views: [] };

test("settings fill only what the cloud lacks", () => {
  const empty = planSettings({}, base, ["A", "B"], 1000, () => "id");
  assert.deepEqual(empty.added, { accounts: 2, targets: 1, prefs: 1, views: 0 });
  assert.ok(empty.writes.some(([path]) => path.join("/") === "accounts/B"), "an account only the data names is created");
  const held = planSettings({ accounts: { A: { displayName: "Mine", displayOrder: 1, active: true } }, targets: { A: { "2026-04": { value: 1 } } }, prefs: { theme: "light" } }, base, ["A"], 1000, () => "id");
  assert.deepEqual(held.added, { accounts: 0, targets: 0, prefs: 0, views: 0 });
  assert.deepEqual(held.writes, []);
  const bad = planSettings({}, { ...base, targets: [{ t: "target", account: "A", month: "2026-13", value: 1, at: null }] }, ["A"], 1, () => "id");
  assert.deepEqual(bad.skipped, ["target A 2026-13"]);
});

test("rows are compared column by column and totals ignore the order of addition", () => {
  const row = (changes = {}) => ({ business_key: "A|1|1", h: "x", gmv: 1, estimated_commission: 1, final_received: null, order_date: "2026-04-02 10:00:00", ...changes });
  assert.equal(firstRowDifference([row()], [row()]), null);
  assert.match(firstRowDifference([row()], [row({ gmv: 2 })]), /gmv/);
  assert.match(firstRowDifference([row()], []), /1 dòng/);
  assert.deepEqual(monthTotals([row(), row({ order_date: null, gmv: 3 })]), { "2026-04": { currentRows: 1, gmv: 1, commission: 1, finalReceived: 0 }, none: { currentRows: 1, gmv: 3, commission: 1, finalReceived: 0 } });
  assert.ok(sameJson({ a: [1, 2], b: 0.1 + 0.2 }, { b: 0.3, a: [1, 2] }));
  assert.ok(!sameJson({ a: 1 }, { a: 1, b: 2 }));
});

test("a report counts as passed only when nothing is left open", () => {
  const report = {
    source: "legacy",
    counts: { batches: { exported: 1, uploaded: 1, alreadyThere: 0, repaired: 0, blocked: [] }, rows: 1, samples: { before: { todo: 0, posted: 0 }, after: { todo: 0, posted: 0, deleted: 0 }, created: 0, updated: 0, kept: 0, missing: [], adjusted: 0 }, settings: { accounts: 0, targets: 0, prefs: 0, views: 0, skipped: [] } },
    parserDrift: { ...summary.drift, acknowledged: false },
    engine: { batchesChecked: 1, batchDifferences: [], oracle: [{ account: "A", ok: true, differences: [] }], skipped: [] },
    undoDelta: { total: 0, d1: 0, unexplained: 0, keys: [] },
    totals: {},
  };
  assert.deepEqual(problems(report), []);
  assert.ok(driftIsZero(report.parserDrift));
  assert.equal(problems({ ...report, parserDrift: { ...report.parserDrift, versionsDiffer: 1 } }).length, 1);
  assert.equal(problems({ ...report, parserDrift: { ...report.parserDrift, versionsDiffer: 1, acknowledged: true } }).length, 0);
  assert.equal(problems({ ...report, counts: { ...report.counts, samples: { ...report.counts.samples, missing: ["x"] } } }).length, 1);
  assert.equal(problems({ ...report, engine: { ...report.engine, oracle: [{ account: "A", ok: false, differences: ["m"] }] } }).length, 1);
  assert.equal(problems({ ...report, undoDelta: { ...report.undoDelta, unexplained: 2 } }).length, 1);
});
