import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

// Caps enforced by firestore.rules; the tests below derive them from Firestore's storage-size formula
// (https://firebase.google.com/docs/firestore/storage-size).
const MAX_BATCHES_PER_SHARD = 900; // worst-case entry is 710 B, so 1000 would leave only ~3% of the 70% budget
const MAX_PAYLOAD_CHARS = 900000; // rules: payload.size() < MAX_PAYLOAD_CHARS
const MAX_DOC_BYTES = 1048576;
const SHARD_BUDGET = MAX_DOC_BYTES * 0.7; // keep ~30% headroom for field growth

const TS = { timestamp: true };
const utf8 = (s) => Buffer.byteLength(s, "utf8");

// Strings are UTF-8 bytes + 1; int, double and timestamp 8; boolean and null 1; maps sum their
// key (string size) and values; arrays sum their values.
function valueSize(v) {
  if (v === null || typeof v === "boolean") return 1;
  if (typeof v === "number" || v === TS) return 8;
  if (typeof v === "string") return utf8(v) + 1;
  if (Array.isArray(v)) return v.reduce((sum, item) => sum + valueSize(item), 0);
  return Object.entries(v).reduce((sum, [k, item]) => sum + utf8(k) + 1 + valueSize(item), 0);
}

// Name: each collection and document id as a string, plus 16. Document: name + fields + 32.
function docSize(path, fields) {
  const name = path.split("/").reduce((sum, id) => sum + utf8(id) + 1, 16);
  return name + valueSize(fields) + 32;
}

const UID = "u".repeat(28); // Firebase Auth uids are 28 characters
const WORST_ENTRY = {
  fileSha: "f".repeat(64),
  filename: "n".repeat(120),
  importedAt: TS,
  order: TS,
  rowCount: 1,
  plannedChunkCount: 1,
  chunkCount: 1,
  attemptId: "a".repeat(8),
  staleAttempts: [
    { attemptId: "b".repeat(8), plannedChunkCount: 1 },
    { attemptId: "c".repeat(8), plannedChunkCount: 1 },
  ],
  spanFirst: "2026-12-01",
  spanLast: "2026-12-31",
  stats: { inserted: 1, updated: 1, unchanged: 1, rejected: 1 },
  state: "compacted",
  undoneAt: TS,
  uploadedBy: { deviceId: "d".repeat(36), label: "l".repeat(40) },
  columnsSha: "f".repeat(64),
  reimportedAt: TS,
};
const BATCH_ID = "x".repeat(36);

test("size formula matches Firestore's documented examples", () => {
  // The docs' task example: 44-byte name, 71 bytes of fields, 147 bytes in total.
  const task = { type: "Personal", done: false, priority: 1, description: "Learn Cloud Firestore" };
  assert.equal(docSize("users/jeff/tasks/my_task_id", {}) - 32, 44);
  assert.equal(valueSize(task), 71);
  assert.equal(docSize("users/jeff/tasks/my_task_id", task), 147);
});

test("a shard of MAX_BATCHES_PER_SHARD worst-case entries keeps 30% headroom under 1 MiB", () => {
  const batches = Object.fromEntries(
    Array.from({ length: MAX_BATCHES_PER_SHARD }, (_, i) => [String(i).padStart(BATCH_ID.length, "x"), WORST_ENTRY]),
  );
  const shard = docSize(`users/${UID}/manifest/${"A".repeat(64)}_2026`, { schema: 1, batches });
  assert.ok(shard < SHARD_BUDGET, `shard ${shard} B >= ${SHARD_BUDGET} B`);
});

test("a chunk at the rules payload cap still fits in one document", () => {
  const chunk = docSize(`users/${UID}/chunks/${"b".repeat(64)}~abcdefgh~000`, {
    schema: 1,
    batchId: "b".repeat(64),
    attemptId: "abcdefgh",
    index: 999,
    rowCount: 5000,
    payload: "p".repeat(MAX_PAYLOAD_CHARS - 1),
  });
  assert.ok(chunk < MAX_DOC_BYTES, `chunk ${chunk} B`);
});

test("firestore.rules enforces the caps derived here", () => {
  const rules = readFileSync(new URL("../../../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, new RegExp(`data\\(\\)\\.batches\\.size\\(\\) <= ${MAX_BATCHES_PER_SHARD};`));
  assert.match(rules, new RegExp(`data\\(\\)\\.payload\\.size\\(\\) < ${MAX_PAYLOAD_CHARS};`));
});
