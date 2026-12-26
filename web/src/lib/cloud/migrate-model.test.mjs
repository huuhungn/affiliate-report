import assert from "node:assert/strict";
import test from "node:test";

import { CloudError } from "./sample-model.ts";
import { aliasKey } from "./column-aliases.ts";
import { MAX_DAY_NOTES } from "./day-notes.ts";
import { deletedAfterEdit, driftIsZero, findCuts, firstRowDifference, monthTotals, parsePayload, peerReasons, planSettings, problems, restoreGaps, sameJson, sampleFields, sampleTombstones } from "./migrate-model.ts";

const header = (counts = {}, extra = {}) => ({
  t: "header",
  schema: 1,
  source: "legacy",
  appVersion: "2.9.1",
  createdAt: "2026-12-17T00:00:00Z",
  device: { id: null, name: null },
  fingerprint: "fp",
  counts: { tombstones: 0, accounts: 0, targets: 0, views: 0, batches: 0, rawRows: 0, samples: { todo: 0, posted: 0, total: 0 }, ...counts },
  ...extra,
});
const summary = { t: "summary", fingerprint: "fp", drift: { versionsChecked: 0, versionsDiffer: 0, keysDiffer: 0, keyChanged: 0, orphanVersions: 0 }, undoDelta: { total: 0, d1: 0, unexplained: 0, items: [] } };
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
  assert.throws(() => parsePayload(text(header({ tombstones: 1 }), summary)), /không khớp/, "the header counts a deletion that never arrived");
  assert.equal(parsePayload(text(header({ tombstones: 1 }), { t: "tombstone", kind: "sample", id: "x", at: 1 }, summary)).tombstones.length, 1);
});

test("an export whose database changed while it was read is refused", () => {
  assert.throws(() => parsePayload(text(header(), { ...summary, fingerprint: "other" })), /thay đổi trong lúc đọc/);
  assert.throws(() => parsePayload(text({ ...header(), fingerprint: undefined }, { ...summary, fingerprint: undefined })), /thay đổi trong lúc đọc/, "a legacy export always carries both");
  const cloud = { ...header(), source: "cloud", fingerprint: undefined };
  assert.equal(parsePayload(text(cloud)).header.source, "cloud", "a cloud backup has no fingerprint");
});

test("restore rejects prototype names as target account codes", () => {
  for (const account of ["__proto__", "constructor", "prototype"]) {
    const payload = { accounts: [], targets: [{ account, month: "2026-12", value: 1 }], pref: null, views: [] };
    assert.throws(() => planSettings({}, payload, [], 1, () => "view"), CloudError);
    assert.equal(Object.hasOwn(Object.prototype, "2026-12"), false);
  }
});

test("peers block until confirmed; only real exchanges count", () => {
  assert.deepEqual(peerReasons(undefined), []);
  const quiet = { syncPackages: 0, recentSyncPackages: 0, lastSyncAt: null, peerDevices: 0, pairedPhoneBatches: 4, recentPairedBatches: 0, lastPairedAt: null, pairingEnabled: false };
  assert.deepEqual(peerReasons(quiet), [], "a phone that imported long ago does not block");
  assert.equal(peerReasons({ ...quiet, syncPackages: 2, lastSyncAt: "2026-12-01T00:00:00Z" }).length, 1);
  assert.equal(peerReasons({ ...quiet, recentPairedBatches: 1, pairingEnabled: true }).length, 2);
});

test("a sample's link moves into the note without loss; nothing is cut unless the user agreed", () => {
  const plain = sampleFields(sample({ status: "posted", postedAt: 9, videoUrl: "https://example.test/v", note: "ghi chú" }));
  assert.deepEqual(plain.adjusted, []);
  assert.equal(plain.fields.postedAt, 9);
  assert.equal(plain.fields.videoUrl, "https://example.test/v");
  const odd = sampleFields(sample({ videoUrl: "javascript:alert(1)", note: "ghi chú" }));
  assert.deepEqual(odd.adjusted, ["videoUrl"]);
  assert.deepEqual(odd.cuts, []);
  assert.equal(odd.fields.videoUrl, null);
  assert.equal(odd.fields.note, "ghi chú javascript:alert(1)");
  assert.equal(sampleFields(sample({ status: "filmed" })).fields.status, "todo");
  assert.equal(sampleFields(sample({ status: "todo", postedAt: 7 })).fields.postedAt, null, "only a posted sample has a posted time");
  assert.equal(sampleFields(sample({ productName: "  " })).fields.productName, "(không tên)");
});

test("text over a cap is listed in full and cut only on request, never the link", () => {
  const long = sample({ productName: "x".repeat(300), note: "y".repeat(600) });
  const refused = sampleFields(long);
  assert.deepEqual(refused.cuts, ["productName", "note"]);
  assert.equal(refused.fields.note.length, 600, "without consent the text stays whole (and the sample is not uploaded)");
  const agreed = sampleFields(long, true);
  assert.equal(agreed.fields.note.length, 500);
  assert.equal(agreed.fields.productName.length, 200);
  // A link outside http(s) joins a long note: the note gives way, the link stays whole.
  const link = "ftp://files.example.test/" + "a".repeat(50);
  const joined = sampleFields(sample({ videoUrl: link, note: "n".repeat(600) }), true);
  assert.deepEqual(joined.cuts, ["note"]);
  assert.equal(joined.fields.note.length, 500);
  assert.ok(joined.fields.note.endsWith(` ${link}`));
  assert.equal(sampleFields(sample({ videoUrl: link, note: "n".repeat(600) })).fields.note, `${"n".repeat(600)} ${link}`);
  // A link that fits nowhere keeps the sample blocked even after consent.
  const huge = sampleFields(sample({ videoUrl: `https://example.test/${"z".repeat(600)}` }), true);
  assert.equal(huge.blocked, true);
  assert.deepEqual(huge.cuts, ["videoUrl"]);
  assert.deepEqual(findCuts({ samples: [long, sample({ id: "00000000-0000-4000-8000-000000000002" })], tombstones: [] }).map((item) => item.fields), [["productName", "note"]]);
  assert.equal(findCuts({ samples: [long], tombstones: [] })[0].note.length, 600, "the screen shows the full text");
});

test("a deletion after the last edit makes the sample a tombstone", () => {
  const tombstones = [{ t: "tombstone", kind: "sample", id: "a", at: 9 }, { t: "tombstone", kind: "import_batch", id: "b", at: 1 }];
  assert.deepEqual([...sampleTombstones({ tombstones })], [["a", 9]]);
  assert.equal(deletedAfterEdit(sample({ clientUpdatedAt: 9 }), 9), true);
  assert.equal(deletedAfterEdit(sample({ clientUpdatedAt: 10 }), 9), false);
  assert.equal(deletedAfterEdit(sample(), undefined), false);
});

const base = { accounts: [{ t: "account", code: "A", displayName: "Alpha", active: true, displayOrder: 1, createdAt: 3 }], targets: [{ t: "target", account: "A", month: "2026-04", value: 100, at: 4 }], pref: { t: "pref", values: { theme: "dark", updated_at: "2026-01-01T00:00:00Z" } }, views: [] };

test("settings: the later edit wins per item and what the cloud keeps is listed", () => {
  const empty = planSettings({}, base, ["A", "B"], 1000, () => "id");
  assert.deepEqual(empty.added, { accounts: 2, targets: 1, prefs: 1, views: 0 });
  assert.ok(empty.writes.some(([path]) => path.join("/") === "accounts/B"), "an account only the data names is created");
  const mine = { accounts: { A: { displayName: "Mine", displayOrder: 1, active: true } }, targets: { A: { "2026-04": { value: 1, at: 100 } } }, prefs: { theme: "light", updated_at: "2026-06-01T00:00:00Z" } };
  const held = planSettings(mine, base, ["A"], 1000, () => "id");
  assert.deepEqual(held.writes, [], "the cloud edit is newer on every item");
  assert.equal(held.conflicts.length, 3, "name, target and theme differ and are listed");
  assert.deepEqual(held.updated, { targets: 0, prefs: 0, views: 0 });
  const stale = planSettings({ ...mine, targets: { A: { "2026-04": { value: 1, at: 2 } } }, prefs: { theme: "light", updated_at: "2025-01-01T00:00:00Z" } }, base, ["A"], 1000, () => "id");
  assert.deepEqual(stale.updated, { targets: 1, prefs: 1, views: 0 }, "a legacy edit made after the cloud's copy replaces it");
  assert.ok(stale.writes.some(([path]) => path.join("/") === "prefs/updated_at"));
  assert.deepEqual(stale.conflicts.length, 1, "only the account name is left to list");
  const same = planSettings({ accounts: { A: { displayName: "Alpha", displayOrder: 1, active: true } }, targets: { A: { "2026-04": { value: 100, at: 4 } } }, prefs: { theme: "dark", updated_at: "2026-01-01T00:00:00Z" } }, base, ["A"], 1000, () => "id");
  assert.deepEqual([same.writes, same.conflicts, same.changed], [[], [], []], "a second run over the same data plans nothing");
  const bad = planSettings({}, { ...base, targets: [{ t: "target", account: "A", month: "2026-13", value: 1, at: null }] }, ["A"], 1, () => "id");
  assert.deepEqual(bad.skipped, ["target A 2026-13"]);
  assert.deepEqual(planSettings({ accounts: { A: { displayName: "Alpha", displayOrder: 1, active: true } } }, base, ["A"], 1, () => "id", new Set(["A"])).conflicts.length, 1, "an account deleted in the old app but present in the cloud is listed");
});

test("notes and column matches are judged one by one, by their own edit time and not by updated_at", () => {
  const header = "Hoa hồng mới";
  const key = aliasKey(header);
  const alias = (field, at) => ({ [key]: { header, field, at } });
  const withPrefs = (prefs) => ({ ...base, accounts: [], targets: [], pref: { t: "pref", values: { ...prefs, updated_at: "2026-01-01T00:00:00Z" } } });
  const plan = (cloud, backup) => {
    const { writes, added, updated, conflicts, skipped, changed } = planSettings({ prefs: cloud }, withPrefs(backup), [], 1000, () => "id");
    return { writes: writes.map(([path, value]) => [path.join("/"), value]), added: added.prefs, updated: updated.prefs, conflicts, skipped, changed };
  };
  const [older, newer] = ["2025-01-01T00:00:00Z", "2026-06-01T00:00:00Z"];
  const note = (text, at) => ({ text, at });
  for (const updated_at of [older, newer]) {
    // Whichever side saved a preference last, each note follows its own time and one the backup does not know stays.
    const mine = { updated_at, day_notes: { "2026-12-01": note("cloud", 9), "2026-12-02": note("cloud", 1), "2026-12-03": note("cloud", 5), "2026-12-04": note("same", 7) }, column_aliases: alias("GMV", 9) };
    const got = plan(mine, { day_notes: { "2026-12-01": note("backup", 5), "2026-12-02": note("backup", 5), "2026-12-04": note("same", 8), "2026-12-05": note("added", 5), "2026-12-06": { text: "undated" } }, column_aliases: alias("Hoa hồng tiêu chuẩn", 5) });
    assert.deepEqual(got.writes, [["prefs/day_notes/2026-12-02", note("backup", 5)], ["prefs/day_notes/2026-12-05", note("added", 5)], ["prefs/day_notes/2026-12-06", note("undated", 1000)]], updated_at);
    assert.deepEqual([got.added, got.updated, got.skipped, got.conflicts.map((line) => line.split(":")[0])], [2, 1, [], ["pref day_notes 2026-12-01", `pref column_aliases ${key}`]]);
  }
  assert.deepEqual(plan({ column_aliases: alias("GMV", 1) }, { column_aliases: alias("Hoa hồng tiêu chuẩn", 5) }).writes, [[`prefs/column_aliases/${key}`, { header, field: "Hoa hồng tiêu chuẩn", at: 5 }]]);

  const full = Object.fromEntries(Array.from({ length: MAX_DAY_NOTES }, (_, index) => [new Date(Date.UTC(2020, 0, 1 + index)).toISOString().slice(0, 10), note("x", 1)]));
  const bad = plan({ day_notes: full }, { day_notes: { "2026-02-30": note("no such day", 1), "2026-12-01": note(" ", 1), "2026-12-02": null, "2026-12-03": note("one too many", 5), "2020-01-01": note("changed", 5) }, column_aliases: { wrong: { header, field: "GMV", at: 1 } } });
  assert.deepEqual(bad.skipped, ["pref day_notes 2026-02-30", "pref day_notes 2026-12-01", "pref day_notes 2026-12-02", "pref day_notes 2026-12-03", "pref column_aliases wrong"]);
  assert.deepEqual(bad.writes, [["prefs/day_notes/2020-01-01", note("changed", 5)]]);
  assert.deepEqual([plan({}, { day_notes: "text" }).skipped, plan({ day_notes: { "2026-12-01": null } }, { day_notes: { "2026-12-01": note("a", 1) } }).added], [["pref day_notes"], 1]);
});

test("a saved view with the same route and name follows the later edit", () => {
  const view = { t: "view", id: "v1", route: "orders", name: "Mine", filters: { account: ["A"] }, isDefault: false, createdAt: 1, updatedAt: 50 };
  const cloudView = (filters, updatedAt) => ({ accounts: { A: { displayName: "A", displayOrder: 1, active: true } }, views: { other: { route: "orders", name: "Mine", filters, isDefault: false, createdAt: 1, updatedAt } } });
  const payload = { accounts: [], targets: [], pref: null, views: [view] };
  assert.deepEqual(planSettings(cloudView({}, 10), payload, [], 1, () => "id").updated, { targets: 0, prefs: 0, views: 1 });
  const kept = planSettings(cloudView({}, 90), payload, [], 1, () => "id");
  assert.deepEqual([kept.writes, kept.conflicts.length], [[], 1]);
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
    counts: { batches: { exported: 1, uploaded: 1, alreadyThere: 0, repaired: 0, blocked: [] }, rows: 1, samples: { before: { todo: 0, posted: 0 }, after: { todo: 0, posted: 0, deleted: 0 }, created: 0, updated: 0, kept: 0, missing: [], adjusted: 0, deleted: 0, differences: [], keptCloud: [], cuts: [] }, settings: { accounts: 0, targets: 0, prefs: 0, views: 0, updated: { targets: 0, prefs: 0, views: 0 }, skipped: [], conflicts: [] } },
    parserDrift: { ...summary.drift, acknowledged: false },
    engine: { batchesChecked: 1, batchDifferences: [], skipped: [], undone: [], tombstoned: [] },
    undoDelta: { total: 0, d1: 0, unexplained: 0, keys: [] },
    totals: {},
  };
  assert.deepEqual(problems(report), []);
  assert.ok(driftIsZero(report.parserDrift));
  assert.equal(problems({ ...report, parserDrift: { ...report.parserDrift, versionsDiffer: 1 } }).length, 1);
  assert.equal(problems({ ...report, parserDrift: { ...report.parserDrift, versionsDiffer: 1, acknowledged: true } }).length, 0);
  assert.equal(problems({ ...report, counts: { ...report.counts, samples: { ...report.counts.samples, missing: ["x"] } } }).length, 1);
  assert.equal(problems({ ...report, undoDelta: { ...report.undoDelta, unexplained: 2 } }).length, 1);
  const withSamples = (changes) => ({ ...report, counts: { ...report.counts, samples: { ...report.counts.samples, ...changes } } });
  assert.equal(problems(withSamples({ differences: ["x: note"] })).length, 1, "a sample field that differs blocks");
  assert.equal(problems(withSamples({ keptCloud: ["x"] })).length, 0, "a newer cloud copy is information only");
  const cut = { id: "x", account: "A", productName: "p", fields: ["note"], accepted: false, blocked: false };
  assert.equal(problems(withSamples({ cuts: [cut] })).length, 1, "a cut nobody agreed to blocks");
  assert.equal(problems(withSamples({ cuts: [{ ...cut, accepted: true }] })).length, 0);
  assert.equal(problems(withSamples({ cuts: [{ ...cut, accepted: true, blocked: true }] })).length, 1, "a link that fits nowhere always blocks");
  assert.equal(problems({ ...report, counts: { ...report.counts, settings: { ...report.counts.settings, skipped: ["pref theme"] } } }).length, 1);
  assert.equal(problems({ ...report, counts: { ...report.counts, settings: { ...report.counts.settings, conflicts: ["target A 2026-04"] } } }).length, 0, "kept cloud values are listed, not blocking");
  assert.equal(problems({ ...report, engine: { ...report.engine, skipped: ["A: nén"] } }).length, 1);
  assert.equal(problems({ ...report, source: "cloud", engine: { ...report.engine, skipped: ["A: nén"] } }).length, 0, "a backup restore lists what it could not compare without blocking");
  assert.equal(problems({ ...report, engine: { ...report.engine, undone: ["f.xlsx"] } }).length, 0, "an import the user undid in the cloud is information");
  assert.equal(problems({ ...report, engine: { ...report.engine, tombstoned: ["f.xlsx"] } }).length, 1, "an import the old app undid but the cloud still holds blocks");
});

test("a restore names what it left alone and how to get it back", () => {
  assert.deepEqual(restoreGaps([], 0), []);
  const [imports, samples] = restoreGaps(["affiliate_orders_1.xlsx"], 2);
  assert.match(imports, /^1 lần nhập .*affiliate_orders_1\.xlsx.*nhập lại đúng tệp đó/);
  assert.match(samples, /^2 mẫu .*thêm lại mẫu/);
});
