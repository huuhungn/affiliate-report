// Compaction tests (TS only): folding a snapshot plus the batches it did not cover must equal the uncompacted fold,
// history and per-batch import changes included. The Python oracle has no compaction, so equivalence with the
// uncompacted fold is the whole contract (the Python side of the fold itself is covered in fold.test.mjs).
import assert from "node:assert/strict";
import test from "node:test";

import { decodeChunk, encodeChunks } from "./chunk.ts";
import { compact } from "./compact.ts";
import { batch, plain, prng } from "./engine-testkit.mjs";
import { byOrder, fold } from "./fold.ts";

const key = (n) => `ACC1|O-${n}|S-1`;

/** The fold input after compacting `covered`: those batches keep only id and order, their rows live in the snapshot. */
function compacted(input, covered) {
  const snapshot = compact(input, covered);
  const cover = new Set(covered);
  return { batches: input.batches.map((b) => (cover.has(b.id) ? { id: b.id, order: b.order } : b)), snapshot };
}

/** compacted fold equals the uncompacted one, down to every version and import change. */
function assertSame(full, input, label) {
  assert.deepStrictEqual(plain(fold(input)), plain(fold(full)), label);
  assert.deepStrictEqual(introducedOf(fold(input)), introducedOf(fold(full)), `${label}: introduced order`);
}

/** Per batch, the versions its file introduced in order: the report line ids follow this. */
const introducedOf = (result) => [...result.introduced].map(([id, list]) => [id, list.map((v) => `${v.row.business_key}@v${v.version}`)]);

/** A snapshot lists original batches only, oldest first, each at most once per row. */
function assertSeen(snapshot, originals, orders) {
  for (const { seen } of snapshot) {
    assert.ok(seen.length > 0);
    assert.ok(seen.every((id) => originals.has(id) && !id.startsWith("snapshot-")));
    for (let i = 1; i < seen.length; i++) {
      assert.ok(byOrder({ id: seen[i - 1], order: orders.get(seen[i - 1]) }, { id: seen[i], order: orders.get(seen[i]) }) < 0, `seen out of order: ${seen}`);
    }
  }
}

const orderOf = (input) => new Map(input.batches.map((b) => [b.id, b.order]));

test("a batch newer than S stays outside the snapshot", () => {
  const full = {
    batches: [
      batch("b1", 1, [[key(1), "A"], [key(2), "A"]]),
      batch("b2", 2, [[key(1), "B"], [key(3), "A"]]),
      batch("b3", 3, [[key(1), "A"], [key(2), "B"]]),
      batch("b4", 4, [[key(1), "B"], [key(3), "B"]]),
    ],
  };
  const input = compacted(full, ["b1", "b2", "b3"]);
  assertSame(full, input, "newer than S");
  // One row per distinct (key, content), K1/A seen in b1 and b3.
  assert.equal(input.snapshot.length, 5);
  assert.deepStrictEqual(input.snapshot.find((r) => r.business_key === key(1) && r.h === "h-A").seen, ["b1", "b3"]);
  assertSeen(input.snapshot, new Set(["b1", "b2", "b3"]), orderOf(full));
  // What is kept for a compacted batch: the version that it introduced, and its import changes.
  const result = fold(input);
  assert.deepStrictEqual(result.history.get(key(1)).map((v) => [v.version, v.batchId]), [[1, "b1"], [2, "b2"], [3, "b3"], [4, "b4"]]);
  assert.deepStrictEqual(result.changes.get("b2"), fold(full).changes.get("b2"));
  assert.equal(result.changes.get("b2").updated.lines, 1);
});

test("equal order values", () => {
  const full = {
    batches: [
      batch("b1", 5, [[key(1), "A"]]),
      batch("b2", 5, [[key(1), "B"], [key(2), "A"]]),
      batch("b3", 5, [[key(1), "A"], [key(2), "A"]]),
      batch("b4", 6, [[key(1), "B"]]),
    ],
  };
  for (const covered of [["b1", "b2"], ["b2", "b3"], ["b1", "b3"], ["b1", "b2", "b3"]]) {
    const input = compacted(full, covered);
    assertSame(full, input, covered.join());
    assertSeen(input.snapshot, new Set(covered), orderOf(full));
  }
  // Ties resolve by id inside seen too.
  assert.deepStrictEqual(compact(full, ["b3", "b1", "b2"]).find((r) => r.business_key === key(1) && r.h === "h-A").seen, ["b1", "b3"]);
});

test("seen follows each source batch's order, not its id or the input order", () => {
  const input = { batches: [batch("b1", 50, [[key(1), "A"]]), batch("b2", 10, [[key(1), "A"]]), batch("b3", 30, [[key(1), "A"]])] };
  assert.deepStrictEqual(compact(input, ["b1", "b2", "b3"])[0].seen, ["b2", "b3", "b1"]);
});

test("a late-migrated batch between b1 and S that shares a key with b1", () => {
  const full = {
    batches: [
      batch("b1", 10, [[key(1), "A"], [key(2), "A"]]),
      batch("b3", 30, [[key(1), "B"], [key(2), "A"]]), // S
      batch("b2", 20, [[key(1), "C"], [key(2), "A"], [key(3), "A"]]), // migrated later, order inside the range
      batch("b4", 40, [[key(1), "C"]]),
    ],
  };
  const input = compacted(full, ["b1", "b3"]);
  assertSame(full, input, "late migrated");
  assert.deepStrictEqual(
    fold(input).history.get(key(1)).map((v) => [v.batchId, v.row.h]),
    [["b1", "h-A"], ["b2", "h-C"], ["b3", "h-B"], ["b4", "h-C"]],
  );
  // Another shape: the late batch carries the same content as b1, so it interleaves as an unchanged row.
  const same = {
    batches: [batch("b1", 10, [[key(1), "A"]]), batch("b3", 30, [[key(1), "B"]]), batch("b2", 20, [[key(1), "A"]])],
  };
  assertSame(same, compacted(same, ["b1", "b3"]), "late migrated, same content");
});

test("successive compactions: S1, a late batch between S1 and S2, then S2", () => {
  const full = {
    batches: [
      batch("b1", 10, [[key(1), "A"], [key(2), "A"]]),
      batch("b2", 20, [[key(1), "B"], [key(3), "A"]]), // S1
      batch("b4", 40, [[key(1), "A"], [key(2), "B"], [key(4), "A"]]), // S2
      batch("b3", 30, [[key(1), "C"], [key(2), "A"]]), // migrated after S1, order between S1 and S2
      batch("b5", 50, [[key(1), "C"], [key(4), "B"]]),
    ],
  };
  const originals = new Set(["b1", "b2", "b3", "b4", "b5"]);
  const afterS1 = compacted({ batches: full.batches.filter((b) => b.id !== "b3") }, ["b1", "b2"]);
  assertSame({ batches: full.batches.filter((b) => b.id !== "b3") }, afterS1, "S1");
  // b3 shows up after S1 was written.
  const withLate = { batches: [...afterS1.batches, full.batches[3]], snapshot: afterS1.snapshot };
  assertSame(full, withLate, "S1 plus the late batch");
  const s2 = compacted(withLate, ["b1", "b2", "b3", "b4"]);
  assertSame(full, s2, "S2");
  assertSeen(s2.snapshot, originals, orderOf(full));
  // S2 replaced S1: nothing of S1's rows is left that S2 does not repeat, and b5 is still a plain batch.
  assert.ok(s2.batches.find((b) => b.id === "b5").rows);
  assert.deepStrictEqual(s2.snapshot.find((r) => r.business_key === key(1) && r.h === "h-A").seen, ["b1", "b4"]);
  // A third pass over S2 changes nothing.
  assertSame(full, compacted(s2, ["b1", "b2", "b3", "b4", "b5"]), "S3");
});

test("a duplicate key inside one file counts once after compaction, everything else is unchanged", () => {
  const full = {
    batches: [batch("b1", 1, [[key(1), "A"], [key(1), "A"], [key(1), "A"], [key(2), "A"]]), batch("b2", 2, [[key(1), "B"]])],
  };
  const before = fold(full);
  const after = fold(compacted(full, ["b1", "b2"]));
  assert.equal(before.changes.get("b1").unchanged_lines, 2);
  assert.equal(after.changes.get("b1").unchanged_lines, 0);
  after.changes.get("b1").unchanged_lines = 2;
  assert.deepStrictEqual(plain(after), plain(before));
});

test("snapshot chunks round-trip through the codec and fold the same", () => {
  const random = prng(3);
  const batches = Array.from({ length: 6 }, (_, b) =>
    batch(`batch-${b}`, b, Array.from({ length: 400 }, (_, n) => [key(n + b * 100), Math.floor(random() * 2)])),
  );
  const full = { batches };
  const covered = batches.slice(0, 4).map((b) => b.id);
  const input = compacted(full, covered);
  const decoded = encodeChunks(input.snapshot, 20000).flatMap(decodeChunk);
  assert.deepStrictEqual(decoded, input.snapshot);
  assertSame(full, { batches: input.batches, snapshot: decoded }, "through chunks");
});

test("random histories: any covered subset, then any larger one", () => {
  for (let seed = 1; seed <= 400; seed++) {
    const random = prng(seed);
    const count = 2 + Math.floor(random() * 6);
    const batches = [];
    for (let i = 0; i < count; i++) {
      const rows = [];
      for (let n = 0; n < 8; n++) if (random() < 0.5) rows.push([key(n), Math.floor(random() * 3)]);
      // Few distinct orders, so ties are common.
      batches.push(batch(`b${i}`, Math.floor(random() * 4), rows));
    }
    const full = { batches };
    const ids = batches.map((b) => b.id);
    const first = ids.filter(() => random() < 0.5);
    const label = `seed ${seed}`;
    if (!first.length) continue;
    const s1 = compacted(full, first);
    assertSame(full, s1, `${label} S1`);
    assertSeen(s1.snapshot, new Set(first), orderOf(full));
    const second = [...new Set([...first, ...ids.filter(() => random() < 0.5)])];
    const s2 = compacted(s1, second);
    assertSame(full, s2, `${label} S2`);
    assertSeen(s2.snapshot, new Set(second), orderOf(full));
    // Distinct (key, content) pairs among the covered batches, nothing more.
    const distinct = new Set(batches.filter((b) => second.includes(b.id)).flatMap((b) => b.rows.map((r) => `${r.business_key}\0${r.h}`)));
    assert.equal(s2.snapshot.length, distinct.size, label);
  }
});

test("a snapshot that cannot be compacted again is refused", () => {
  const full = { batches: [batch("b1", 1, [[key(1), "A"]]), batch("b2", 2, [[key(1), "B"]]), batch("b3", 3, [[key(1), "A"]])] };
  const s1 = compacted(full, ["b1", "b2"]);
  assert.throws(() => compact(s1, ["b1"]), /in an earlier snapshot but not in the new one/);
  assert.throws(() => compact(full, ["b9"]), /unknown batch b9/);
  assert.deepStrictEqual(compact(full, []), []);
  assert.equal(compact(s1, ["b1", "b2", "b3"]).length, 2);
});

test("the file order of a batch's new versions survives compaction, so report line ids do not move", () => {
  const X = key(9);
  const full = {
    batches: [
      batch("b1", 1, [[key(1), 0]]),
      batch("b2", 2, [[key(1), 3]]),
      // X is new in b3 and sits before K, whose content goes back to the one of b1 (the snapshot row of b1).
      batch("b3", 3, [[X, 1], [key(1), 0], [key(2), 2]]),
    ],
  };
  const expected = introducedOf(fold(full));
  assert.deepStrictEqual(expected[2], ["b3", [`${X}@v1`, `${key(1)}@v3`, `${key(2)}@v1`]]);
  const input = compacted(full, ["b1", "b2", "b3"]);
  assert.deepStrictEqual(introducedOf(fold(input)), expected);
  // Through the chunk codec, and again after a second compaction that adds a later batch.
  const stored = { ...input, snapshot: encodeChunks(input.snapshot).flatMap(decodeChunk) };
  assert.deepStrictEqual(introducedOf(fold(stored)), expected);
  const later = { batches: [...full.batches, batch("b4", 4, [[X, 5], [key(1), 3]])] };
  const again = compacted({ batches: [...stored.batches, later.batches[3]], snapshot: stored.snapshot }, ["b1", "b2", "b3"]);
  assert.deepStrictEqual(introducedOf(fold(again)), introducedOf(fold(later)));
  // A snapshot that gives two rows of one batch the same file position is corrupt.
  const clash = input.snapshot.map((row) => ({ ...row, pos: row.pos.map(() => 0) }));
  assert.throws(() => fold({ batches: input.batches, snapshot: clash }), /share file position/);
});
