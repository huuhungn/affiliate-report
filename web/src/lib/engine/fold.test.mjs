// Fold tests: hand-built unit cases for the semantics, then the oracle.
//
// The oracle is what the retired Python import path wrote when it imported sequences of fixture workbooks into a fresh
// SQLite database (fold-cases.json in golden.json.gz); the test deep-equals current lines, the history of every key and the
// per-batch import changes with the TypeScript fold of the same files. Undo cases compare against the D1 reference
// (replay of the remaining files); Python's own undo is compared where D1 and Python agree.
// Comparison policy: money, counts and dates exact (deepStrictEqual); no rate is involved here.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { GOLDEN, batch, prng, row, shuffle } from "./engine-testkit.mjs";
import { compact } from "./compact.ts";
import { assertNoCollisions, expandBatches, fold, toOrderRow } from "./fold.ts";
import { ValueError, readXlsx } from "./parser.ts";

const K = "ACC1|O-1|S-1";
const key = (n) => `ACC1|O-${String(n).padStart(2, "0")}|S-1`;

const versions = (result, key) => result.history.get(key).map((v) => [v.version, v.batchId, v.row.h, v.isCurrent]);

test("a key's versions are the runs of equal content over the replay", () => {
  const result = fold({
    batches: [
      batch("b1", 1, [[K, "A"], ["ACC1|O-2|S-1", "x"]]),
      batch("b2", 2, [[K, "B"]]),
      batch("b3", 3, [[K, "B"], ["ACC1|O-3|S-1", "y"]]),
      batch("b4", 4, [[K, "A"]]),
    ],
  });
  // A, B, B, A: the second B is unchanged, the return to A is a third version.
  assert.deepStrictEqual(versions(result, K), [[1, "b1", "h-A", false], [2, "b2", "h-B", false], [3, "b4", "h-A", true]]);
  assert.equal(result.current.length, 3);
  assert.deepStrictEqual(
    [...result.changes].map(([id, c]) => [id, c.inserted.lines, c.updated.lines, c.unchanged_lines, c.still_current_lines, c.superseded_lines]),
    [["b1", 2, 0, 0, 1, 1], ["b2", 0, 1, 0, 0, 1], ["b3", 1, 0, 1, 1, 0], ["b4", 0, 1, 0, 1, 0]],
  );
});

test("a repeated key inside one file creates one version and counts the rest as unchanged", () => {
  const result = fold({ batches: [batch("b1", 1, [[K, "A"], [K, "A"], [K, "A"]])] });
  assert.equal(result.history.get(K).length, 1);
  assert.deepStrictEqual(
    [result.changes.get("b1").inserted.lines, result.changes.get("b1").unchanged_lines],
    [1, 2],
  );
});

test("equal orders break ties by batch id, the order of the input never matters", () => {
  const batches = [batch("b2", 5, [[K, "B"]]), batch("b1", 5, [[K, "A"]]), batch("b3", 5, [[K, "C"]])];
  const expected = [[1, "b1", "h-A", false], [2, "b2", "h-B", false], [3, "b3", "h-C", true]];
  const random = prng(7);
  for (let round = 0; round < 12; round++) {
    assert.deepStrictEqual(versions(fold({ batches: shuffle(batches, random) }), K), expected);
  }
  // The order wins over the id: "z" is older than "a" here.
  const result = fold({ batches: [batch("a", 2, [[K, "A"]]), batch("z", 1, [[K, "Z"]])] });
  assert.deepStrictEqual(versions(result, K), [[1, "z", "h-Z", false], [2, "a", "h-A", true]]);
});

test("D1: undo means folding the remaining batches (newest remaining file wins)", () => {
  // batch1 K=A, batch2 K=B, batch3 K=B (unchanged, so it creates no version). Undo batch2.
  const all = [batch("b1", 1, [[K, "A"], ["ACC1|O-2|S-1", 0]]), batch("b2", 2, [[K, "B"], ["ACC1|O-3|S-1", 0]]), batch("b3", 3, [[K, "B"], ["ACC1|O-4|S-1", 0]])];
  const before = fold({ batches: all });
  assert.deepStrictEqual(versions(before, K), [[1, "b1", "h-A", false], [2, "b2", "h-B", true]]);
  assert.equal(before.changes.get("b3").updated.lines, 0);

  const after = fold({ batches: all.filter((b) => b.id !== "b2") });
  assert.equal(after.current.find((r) => r.business_key === K).h, "h-B");
  // batch3 now carries the change from A to B; Python's undo would have answered A.
  assert.deepStrictEqual(versions(after, K), [[1, "b1", "h-A", false], [2, "b3", "h-B", true]]);
  assert.equal(after.changes.get("b3").updated.lines, 1);
  assert.equal(after.changes.get("b3").lines_with_undone_predecessor, 0);
  assert.ok(!after.history.has("ACC1|O-3|S-1"), "a key only the undone batch carried is gone");
});

test("import changes: money delta, ineligible lines and status transitions", () => {
  const keys = [0, 1, 2, 3].map((n) => `ACC1|O-${n}|S-1`);
  const result = fold({
    batches: [
      batch("b1", 1, keys.map((key) => [key, 0])),
      // content 2 is ineligible (gmv 3000, commission 300, final received 100); content 1 pending (gmv 2000, final null).
      batch("b2", 2, [[keys[0], 2], [keys[1], 2], [keys[2], 1], [keys[3], 0]]),
    ],
  });
  const change = result.changes.get("b2");
  assert.deepStrictEqual(change.updated, {
    lines: 3,
    // after: gross 3000+3000+2000, actual gmv 2000, initial 300+300+200, actual commission 200, final 100+100+0
    // before: three settled lines of gmv 1000, commission 100, final received 0
    delta: { actual_commission: 200 - 300, actual_gmv: 2000 - 3000, gross_gmv: 8000 - 3000, initial_commission: 800 - 300, final_received: 200 },
  });
  assert.deepStrictEqual(change.status_transitions, [
    { from: "settled", to: "ineligible", lines: 2 },
    { from: "settled", to: "pending", lines: 1 },
  ]);
  assert.deepStrictEqual([change.unchanged_lines, change.still_current_lines, change.superseded_lines], [1, 3, 0]);
  assert.deepStrictEqual(result.changes.get("b1").inserted, {
    lines: 4, actual_commission: 400, actual_gmv: 4000, gross_gmv: 4000, initial_commission: 400, final_received: 0,
  });
  assert.equal(result.changes.get("b1").superseded_lines, 3);
});

test("a batch with no rows is fine and a corrupt input is refused", () => {
  assert.deepStrictEqual(fold({ batches: [] }).current, []);
  assert.equal(fold({ batches: [batch("b1", 1, [])] }).changes.get("b1").inserted.lines, 0);
  assert.throws(() => fold({ batches: [batch("b1", 1, []), batch("b1", 2, [])] }), /duplicate batch id b1/);
  const snapshot = [{ ...row(K, "A"), seen: ["nope"], pos: [0] }];
  assert.throws(() => fold({ batches: [{ id: "b1", order: 1 }], snapshot }), /unknown batch nope/);
  assert.throws(() => fold({ batches: [batch("b1", 1, [[K, "A"]])], snapshot: [{ ...row(K, "A"), seen: ["b1"], pos: [0] }] }), /has rows and is also named/);
  assert.throws(() => toOrderRow({ _row_number: 2, _rejected: { row_number: 2, reason: "x" } }), TypeError);
  assert.deepStrictEqual(expandBatches({ batches: [{ id: "b1", order: 1 }], snapshot: [{ ...row(K, "A"), seen: ["b1"], pos: [0] }] })[0].rows, [row(K, "A")]);
});

test("a key twice in one file with different content is a collision, as in db.py import_rows", () => {
  const keys = [1, 2, 3, 4].map((n) => key(n));
  const rows = [...keys.map((k) => row(k, "A")), ...keys.map((k) => row(k, "B"))];
  assert.throws(() => assertNoCollisions(rows), (error) => {
    assert.ok(error instanceof ValueError);
    assert.equal(error.message, `File có 4 business key trùng nhưng khác nội dung: ${keys.slice(0, 3).join(", ")}`);
    return true;
  });
  // The same content twice is fine, and so is the same key in two files.
  assertNoCollisions([row(K, "A"), row(K, "A")]);
  assert.throws(() => fold({ batches: [batch("b1", 1, [[K, "A"], [K, "B"]])] }), /^ValueError: batch b1: File có 1 business key/);
  // A snapshot can name one batch for two contents of a key: the same collision after expansion.
  assert.throws(
    () => fold({ batches: [{ id: "b1", order: 1 }], snapshot: [{ ...row(K, "A"), seen: ["b1"], pos: [0] }, { ...row(K, "B"), seen: ["b1"], pos: [1] }] }),
    /batch b1: File có 1 business key/,
  );
});

test("a batch with a non-finite order, or a snapshot row naming a batch twice, is refused", () => {
  for (const order of [Number.NaN, Infinity, -Infinity, undefined]) {
    assert.throws(() => fold({ batches: [{ id: "b1", order, rows: [] }] }), /non-finite order/);
  }
  assert.throws(
    () => fold({ batches: [{ id: "b1", order: 1 }], snapshot: [{ ...row(K, "A"), seen: ["b1", "b1"], pos: [0, 1] }] }),
    /lists a batch twice/,
  );
});

test("the result is sorted by business key, whatever the batches and their compaction", () => {
  const keys = ["ACC1|O-9|S-1", "ACC1|O-10|S-1", "ACC1|O-1|S-1", "ACC2|O-1|S-1", "ACC1|O-2|S-1"];
  const full = { batches: [batch("b1", 1, keys.slice(0, 3).map((k) => [k, 0])), batch("b2", 2, keys.slice(2).map((k) => [k, 1]))] };
  const sorted = [...keys].sort();
  const result = fold(full);
  assert.deepStrictEqual(result.current.map((r) => r.business_key), sorted);
  assert.deepStrictEqual([...result.history.keys()], sorted);
  for (const versions of result.history.values()) assert.deepStrictEqual(versions.map((v) => v.version), versions.map((_, i) => i + 1));
  // Same arrays, in the same order, from a shuffled input and from a compacted one (no sorting in the comparison).
  const shuffled = fold({ batches: shuffle(full.batches, prng(2)) });
  assert.deepStrictEqual(shuffled.current, result.current);
  assert.deepStrictEqual([...shuffled.history], [...result.history]);
  const snapshot = compact(full, ["b1", "b2"]).reverse();
  const viaSnapshot = fold({ batches: full.batches.map(({ id, order }) => ({ id, order })), snapshot });
  assert.deepStrictEqual(viaSnapshot.current, result.current);
  assert.deepStrictEqual([...viaSnapshot.history], [...result.history]);
  assert.deepStrictEqual([...viaSnapshot.changes], [...result.changes]);
});

test("60k rows fold within a budget", (t) => {
  const batches = [];
  for (let b = 0; b < 3; b++) {
    const rows = [];
    // Each batch re-covers most of the previous one and changes one row in ten.
    for (let n = b * 7000; n < b * 7000 + 20000; n++) rows.push([`ACC1|O-${n}|S-1`, n % 10 === 0 ? b : 0]);
    batches.push(batch(`b${b}`, b, rows));
  }
  const started = performance.now();
  const result = fold({ batches });
  const elapsed = performance.now() - started;
  assert.equal(result.current.length, 34000);
  t.diagnostic(`fold of 60000 occurrences: ${elapsed.toFixed(0)} ms`);
  assert.ok(elapsed < 2000, `fold took ${elapsed} ms`);
});

// ---- Oracle -------------------------------------------------------------------------------------

const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);
const view = (versionList) =>
  [...versionList].reverse().map((v) => ({
    version: v.version,
    is_current: v.isCurrent,
    batch: v.batchId,
    h: v.row.h,
    account: v.row.business_key.split("|")[0],
    order_id: v.row.order_id,
    sku_id: v.row.sku_id,
    status: v.row.status,
    gmv: v.row.gmv,
    units_sold: v.row.units_sold,
    units_refunded: v.row.units_refunded,
    estimated_commission: v.row.estimated_commission,
    final_received: v.row.final_received,
    order_date: v.row.order_date,
    settlement_date: v.row.settlement_date,
  }));

/** What a real undo legitimately changes: version numbers keep gaps and the undone-predecessor count is not zero. */
function comparable(state) {
  const omit = (object, name) => Object.fromEntries(Object.entries(object).filter(([field]) => field !== name));
  return {
    current: state.current,
    history: Object.fromEntries(Object.entries(state.history).map(([key, items]) => [key, items.map((item) => omit(item, "version"))])),
    changes: Object.fromEntries(Object.entries(state.changes).map(([id, change]) => [id, omit(change, "lines_with_undone_predecessor")])),
  };
}

const parsed = new Map();
async function load(file, account) {
  const id = `${file}\0${account}`;
  if (!parsed.has(id)) {
    const { rows } = await readXlsx(new Uint8Array(readFileSync(`${GOLDEN}${file}`)), account);
    parsed.set(id, rows.filter((r) => !r._rejected).map(toOrderRow));
  }
  return parsed.get(id);
}

function snapshotOf(result) {
  return {
    current: [...result.current].sort((a, b) => byKey(a.business_key, b.business_key)),
    history: Object.fromEntries([...result.history].sort(([a], [b]) => byKey(a, b)).map(([key, list]) => [key, view(list)])),
    changes: Object.fromEntries(result.changes),
  };
}

{
  const { cases, rejected } = JSON.parse(readFileSync(`${GOLDEN}fold-cases.json`, "utf8"));
  test(`oracle: ${rejected.length} file Python's import_rows rejects`, async () => {
    assert.ok(rejected.length > 0);
    for (const { file, account, message } of rejected) {
      const rows = await load(file, account);
      assert.throws(() => assertNoCollisions(rows), (error) => error instanceof ValueError && error.message === message, file);
      assert.throws(() => fold({ batches: [{ id: "b1", order: 1, rows }] }), (error) => error.message.endsWith(message), file);
    }
  });
  test(`oracle: ${cases.length} import sequences`, async (t) => {
    for (const testCase of cases) {
      await t.test(testCase.name, async () => {
        const skipped = new Set([...testCase.undone, ...testCase.expected.duplicates]);
        const batches = [];
        for (const step of testCase.steps) {
          if (!skipped.has(step.id)) batches.push({ id: step.id, order: step.order, rows: await load(step.file, step.account) });
        }
        const expected = testCase.expected;
        const sorted = (list) => [...list].sort((a, b) => byKey(a.business_key, b.business_key));
        // The input order must not matter: fold a shuffled copy as well.
        for (const input of [batches, shuffle(batches, prng(1))]) {
          const actual = snapshotOf(fold({ batches: input }));
          assert.deepStrictEqual(actual.current, sorted(expected.current));
          assert.deepStrictEqual(actual.history, expected.history);
          assert.deepStrictEqual(actual.changes, expected.changes);
        }
        if (testCase.python_undo) {
          const actual = snapshotOf(fold({ batches }));
          if (testCase.agree) {
            assert.deepStrictEqual(comparable(actual), comparable(testCase.python_undo), "D1 equals Python's undo where no key is left unchanged across the batch");
          } else {
            assert.notDeepStrictEqual(actual.current, sorted(testCase.python_undo.current), "the documented D1 divergence from Python's undo");
          }
        }
      });
    }
  });
}

test("fold keeps the batches it expanded, so the report model does not expand them again", () => {
  const input = { batches: [{ id: "b2", order: 2, rows: [row(K, "B")] }, { id: "b1", order: 1 }], snapshot: [{ ...row(K, "A"), seen: ["b1"], pos: [0] }] };
  assert.deepStrictEqual(fold(input).expanded, expandBatches(input));
});
