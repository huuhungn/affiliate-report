// Chunk codec tests: lossless round trip, the byte cap with long and non-ASCII names, snapshot chunks with their
// per-chunk batches table, and the refusal rules of a reader.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CHUNK_PAYLOAD_CAP, CHUNK_SCHEMA, decodeChunk, encodeChunks, encodeInSlices } from "./chunk.ts";
import { GOLDEN, prng, row, shuffle } from "./engine-testkit.mjs";
import { ORDER_COLUMNS, toOrderRow } from "./fold.ts";
import { readXlsx } from "./parser.ts";

const bytes = (chunk) => Buffer.byteLength(chunk.payload, "utf8");
const decodeAll = (chunks) => chunks.flatMap(decodeChunk);

/** Rows with a long product name built from `unit`, `length` characters (not bytes) long. */
const named = (count, unit, length) =>
  Array.from({ length: count }, (_, n) =>
    row(`ACC1|O-${n}|S-1`, n % 4, { product_name: `${n} `.concat(unit.repeat(length)).slice(0, length) }),
  );

/** Every chunk fits the cap and is tight: one more row would not have fit (so no byte is wasted or miscounted). */
function assertPacked(rows, chunks, cap) {
  let start = 0;
  chunks.forEach((chunk, index) => {
    assert.ok(bytes(chunk) <= cap, `chunk ${index} has ${bytes(chunk)} bytes, cap ${cap}`);
    const next = rows[start + chunk.rowCount];
    if (next) {
      const joined = encodeChunks([...rows.slice(start, start + chunk.rowCount), next], Infinity);
      assert.equal(joined.length, 1);
      assert.ok(bytes(joined[0]) > cap, `chunk ${index} could have taken one more row`);
    }
    start += chunk.rowCount;
  });
  assert.equal(start, rows.length);
}

test("500-character names never pass the cap, ASCII or not, and the round trip is lossless", () => {
  const cases = [
    ["ascii", "x"],
    ["accents", "Áo thun ạ"],
    ["cjk", "漢字仮名"],
    ["emoji", "😀"],
    ["quotes and escapes", '"\\\n\t<&>\u2028'],
  ];
  for (const [label, unit] of cases) {
    const rows = named(3000, unit, 500);
    const chunks = encodeChunks(rows);
    assert.ok(chunks.length > 1, label);
    assert.ok(chunks.every((chunk) => bytes(chunk) <= CHUNK_PAYLOAD_CAP && chunk.schema === CHUNK_SCHEMA), label);
    assert.deepStrictEqual(decodeAll(chunks), rows, label);
    assert.equal(chunks.reduce((sum, chunk) => sum + chunk.rowCount, 0), rows.length);
    assertPacked(rows, chunks, CHUNK_PAYLOAD_CAP);
  }
});

test("a smaller cap packs exactly, boundary included", () => {
  const random = prng(11);
  const rows = Array.from({ length: 400 }, (_, n) => row(`ACC1|O-${n}|S-1`, n % 3, { product_name: "é😀x".repeat(Math.floor(random() * 40)) }));
  for (const cap of [3000, 5000, 12345, 80000]) {
    const chunks = encodeChunks(rows, cap);
    assert.deepStrictEqual(decodeAll(chunks), rows);
    assertPacked(rows, chunks, cap);
  }
});

test("rows stay in order, nulls and numbers survive, an empty list gives no chunk", () => {
  assert.deepStrictEqual(encodeChunks([]), []);
  const rows = [
    row("ACC1|O-1|S-1", 0, { final_received: null, settlement_date: "2026-12-05 00:00:00", gmv: 0 }),
    row("ACC1|O-2|S-1", 1, { final_received: -1500, gmv: Number.MAX_SAFE_INTEGER }),
  ];
  const [chunk] = encodeChunks(rows);
  assert.deepStrictEqual(Object.keys(JSON.parse(chunk.payload)).slice(0, 2), ["business_key", "h"]);
  assert.deepStrictEqual(decodeChunk(chunk), rows);
  assert.deepStrictEqual(Object.keys(decodeChunk(chunk)[0]), [...ORDER_COLUMNS]);
  assert.ok(!("seen" in decodeChunk(chunk)[0]));
  assert.ok(!chunk.payload.includes("_raw"));
});

test("a single row over the cap is refused instead of written", () => {
  assert.throws(() => encodeChunks([row("ACC1|O-1|S-1", 0, { product_name: "x".repeat(2000) })], 1000), RangeError);
});

// ---- Snapshot chunks ----------------------------------------------------------------------------

function snapshotRows(count, random, pool, perRow) {
  return Array.from({ length: count }, (_, n) => {
    const seen = shuffle(pool, random).slice(0, perRow);
    return { ...row(`ACC1|O-${n}|S-1`, n % 5), seen, pos: seen.map((_, at) => (n + at) * 7) };
  });
}

test("chunks are byte for byte those of v3.11.0, encoded in one go or in slices that let the page run", async () => {
  const hash = (chunks) => createHash("sha256").update(JSON.stringify(chunks)).digest("hex");
  const pool = Array.from({ length: 40 }, (_, n) => `batch-${n}-é`);
  const cases = [
    [named(3000, 'Áo "漢字" 😀 ', 500), "da8c65cf4a5fbaa631e0f7a05e75ec14cf3bbb7210c450e667dd877aeb66caa2"],
    [snapshotRows(3000, prng(7), pool, 6), "95d587072ca0cb49d546de62ece18be6e52939544110f239800b0b1b378ee613"],
  ];
  for (const [rows, expected] of cases) {
    assert.equal(hash(encodeChunks(rows)), expected);
    let turns = 0;
    let done = false;
    const other = () => done || (turns++, setImmediate(other));
    other();
    const chunks = await encodeInSlices(rows);
    done = true;
    assert.equal(hash(chunks), expected);
    assert.ok(turns > 1, "nothing else ran while the rows were encoded");
  }
  assert.deepStrictEqual(await encodeInSlices([]), []);
  await assert.rejects(encodeInSlices([row("ACC1|O-1|S-1", 0, { gmv: Number.NaN })]), TypeError);
});

test("snapshot chunks carry a seen column and their own batches table, both inside the cap", () => {
  const random = prng(5);
  // Long ids and long seen lists make the table a real part of the budget.
  const pool = Array.from({ length: 900 }, (_, n) => `${n.toString(16).padStart(8, "0")}-1111-4222-8333-${"ab".repeat(10)}`);
  const rows = snapshotRows(1500, random, pool, 60);
  const chunks = encodeChunks(rows);
  assert.ok(chunks.length > 1);
  for (const chunk of chunks) {
    const payload = JSON.parse(chunk.payload);
    assert.ok(Array.isArray(payload.batches) && payload.batches.length > 0);
    assert.ok(payload.seen.flat().every((slot) => slot < payload.batches.length));
  }
  assertPacked(rows, chunks, CHUNK_PAYLOAD_CAP);
  assert.deepStrictEqual(decodeAll(chunks), rows);
  // Each chunk decodes alone: the table is not shared between chunks.
  assert.deepStrictEqual(decodeChunk(chunks[1]), rows.slice(chunks[0].rowCount, chunks[0].rowCount + chunks[1].rowCount));
});

test("ids shared across rows share one table slot; a batch twice in one seen list is refused", () => {
  const rows = [
    { ...row("ACC1|O-1|S-1", 0), seen: ["b2", "b1"], pos: [4, 1] },
    { ...row("ACC1|O-2|S-1", 1), seen: ["b1"], pos: [0] },
    { ...row("ACC1|O-3|S-1", 2), seen: [], pos: [] },
  ];
  const [chunk] = encodeChunks(rows);
  assert.deepStrictEqual(JSON.parse(chunk.payload).batches, ["b2", "b1"]);
  assert.deepStrictEqual(decodeChunk(chunk), rows);
  assertPacked(rows, [chunk], CHUNK_PAYLOAD_CAP);
  assert.throws(() => encodeChunks([rows[0], row("ACC1|O-9|S-1", 0)]), /either snapshot rows or plain rows/);
  assert.throws(() => encodeChunks([{ ...rows[0], seen: ["b2", "b1", "b2"], pos: [1, 2, 3] }]), /column seen must list each batch id once/);
  for (const pos of [[1], [1, 2, 3], [-1, 2], [0.5, 1], undefined]) {
    assert.throws(() => encodeChunks([{ ...rows[0], pos }]), /column pos must hold one file index per seen batch/);
  }
  assert.throws(() => encodeChunks([{ ...rows[0], seen: [1] }]), /column seen/);
});

test("the encoder refuses values that do not fit a column instead of writing null", () => {
  const bad = [
    ["gmv", Number.NaN], ["gmv", Infinity], ["final_received", -Infinity], ["gmv", "2000"], ["gmv", null], ["gmv", undefined],
    ["product_name", 5], ["status", null], ["business_key", undefined], ["order_date", new Date(0)],
  ];
  for (const [column, value] of bad) {
    assert.throws(() => encodeChunks([row("ACC1|O-1|S-1", 0), row("ACC1|O-2|S-1", 0, { [column]: value })]), (error) => {
      assert.ok(error instanceof TypeError);
      assert.match(error.message, new RegExp(`^row 1: column ${column} `));
      return true;
    }, `${column}=${String(value)}`);
  }
  const missing = row("ACC1|O-1|S-1", 0);
  delete missing.units_sold;
  assert.throws(() => encodeChunks([missing]), /column units_sold/);
  // -0 is written as 0, the one normalization.
  assert.equal(decodeChunk(encodeChunks([row("ACC1|O-1|S-1", 0, { gmv: -0 })])[0])[0].gmv, 0);
});

// ---- Readers ------------------------------------------------------------------------------------

test("a reader refuses a newer schema, a bad schema and a payload that disagrees with its row count", () => {
  const [chunk] = encodeChunks([row("ACC1|O-1|S-1", 0)]);
  assert.throws(() => decodeChunk({ ...chunk, schema: 2 }), /update the app/);
  assert.throws(() => decodeChunk({ ...chunk, schema: CHUNK_SCHEMA + 1000 }), /update the app/);
  for (const schema of [0, -1, 1.5, Number.NaN, undefined]) assert.throws(() => decodeChunk({ ...chunk, schema }), /invalid chunk schema/);
  assert.throws(() => decodeChunk({ ...chunk, rowCount: 2 }), /does not hold 2 rows/);
  const payload = JSON.parse(chunk.payload);
  delete payload.gmv;
  assert.throws(() => decodeChunk({ ...chunk, payload: JSON.stringify(payload) }), /chunk corrupt: column gmv/);
  assert.throws(() => decodeChunk({ ...chunk, payload: "{" }), SyntaxError);
  for (const payloadText of ["null", "[]", "5"]) assert.throws(() => decodeChunk({ ...chunk, payload: payloadText }), /chunk corrupt: column payload/);
});

test("a reader checks every value: types, finite numbers, batch slots", () => {
  const plainChunk = encodeChunks([row("ACC1|O-1|S-1", 0)])[0];
  const withSeen = encodeChunks([{ ...row("ACC1|O-1|S-1", 0), seen: ["b1", "b2"], pos: [3, 9] }])[0];
  const edit = (chunk, change) => {
    const payload = JSON.parse(chunk.payload);
    change(payload);
    return { ...chunk, payload: JSON.stringify(payload) };
  };
  const corrupt = [
    [plainChunk, (p) => (p.gmv = ["2000"]), "gmv"],
    [plainChunk, (p) => (p.gmv = [null]), "gmv"],
    [plainChunk, (p) => (p.units_sold = ["Infinity"]), "units_sold"],
    [plainChunk, (p) => (p.final_received = ["1"]), "final_received"],
    [plainChunk, (p) => (p.status = [null]), "status"],
    [plainChunk, (p) => (p.business_key = [7]), "business_key"],
    [plainChunk, (p) => (p.product_name = [{}]), "product_name"],
    [withSeen, (p) => (p.seen = [[0, 2]]), "seen"],
    [withSeen, (p) => (p.seen = [[-1]]), "seen"],
    [withSeen, (p) => (p.seen = [[0.5]]), "seen"],
    [withSeen, (p) => (p.seen = [["0"]]), "seen"],
    [withSeen, (p) => (p.seen = [[0, 0]]), "seen"],
    [withSeen, (p) => (p.seen = [0]), "seen"],
    [withSeen, (p) => (p.seen = []), "seen"],
    [withSeen, (p) => (p.pos = [[1]]), "pos"],
    [withSeen, (p) => (p.pos = [[-1, 2]]), "pos"],
    [withSeen, (p) => (p.pos = [[0.5, 2]]), "pos"],
    [withSeen, (p) => (p.pos = []), "pos"],
    [withSeen, (p) => delete p.pos, "pos"],
    [withSeen, (p) => (p.batches = ["b1", 2]), "batches"],
    [withSeen, (p) => delete p.batches, "batches"],
  ];
  for (const [chunk, change, column] of corrupt) {
    assert.throws(() => decodeChunk(edit(chunk, change)), new RegExp(`^Error: chunk corrupt: column ${column} `), `${column}: ${change}`);
  }
  assert.deepStrictEqual(decodeChunk(edit(withSeen, () => {}))[0].seen, ["b1", "b2"]);
  assert.deepStrictEqual(decodeChunk(edit(withSeen, () => {}))[0].pos, [3, 9]);
});



// ---- Oracle: real parsed rows --------------------------------------------------------------------

test("oracle: parsed fixture rows round-trip", async () => {
  for (const file of ["affiliate_orders_generated-many.xlsx", "affiliate_orders_synthetic-rows.xlsx", "affiliate_orders_e2e-sample.xlsx"]) {
    const { rows } = await readXlsx(new Uint8Array(readFileSync(`${GOLDEN}${file}`)), "ACC1");
    const stored = rows.filter((r) => !r._rejected).map(toOrderRow);
    assert.ok(stored.length > 0, file);
    assert.deepStrictEqual(decodeAll(encodeChunks(stored)), stored, file);
    assert.deepStrictEqual(decodeAll(encodeChunks(stored, 8000)), stored, file);
  }
});
