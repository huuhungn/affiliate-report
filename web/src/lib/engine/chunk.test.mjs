// Chunk codec tests: lossless round trip, the byte cap with long and non-ASCII names, snapshot chunks with their
// per-chunk batches table, and the refusal rules of a reader.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { CHUNK_PAYLOAD_CAP, CHUNK_SCHEMA, decodeChunk, encodeChunks } from "./chunk.ts";
import { GOLDEN, goldenReady, oracleOptions, prng, row } from "./engine-testkit.mjs";
import { toOrderRow } from "./fold.ts";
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
  assert.ok(!("seen" in decodeChunk(chunk)[0]));
  assert.ok(!chunk.payload.includes("_raw"));
});

test("a single row over the cap is refused instead of written", () => {
  assert.throws(() => encodeChunks([row("ACC1|O-1|S-1", 0, { product_name: "x".repeat(2000) })], 1000), RangeError);
});

// ---- Snapshot chunks ----------------------------------------------------------------------------

function snapshotRows(count, random, pool, perRow) {
  return Array.from({ length: count }, (_, n) => ({
    ...row(`ACC1|O-${n}|S-1`, n % 5),
    seen: Array.from({ length: perRow }, () => pool[Math.floor(random() * pool.length)]),
  }));
}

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

test("repeated ids inside one seen list and across rows share one table slot", () => {
  const rows = [
    { ...row("ACC1|O-1|S-1", 0), seen: ["b2", "b1", "b2"] },
    { ...row("ACC1|O-2|S-1", 1), seen: ["b1"] },
    { ...row("ACC1|O-3|S-1", 2), seen: [] },
  ];
  const [chunk] = encodeChunks(rows);
  assert.deepStrictEqual(JSON.parse(chunk.payload).batches, ["b2", "b1"]);
  assert.deepStrictEqual(decodeChunk(chunk), rows);
  assertPacked(rows, [chunk], CHUNK_PAYLOAD_CAP);
  assert.throws(() => encodeChunks([rows[0], row("ACC1|O-9|S-1", 0)]), /either snapshot rows or plain rows/);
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
  assert.throws(() => decodeChunk({ ...chunk, payload: JSON.stringify(payload) }), /column gmv/);
  assert.throws(() => decodeChunk({ ...chunk, payload: "{" }), SyntaxError);
});

// ---- Oracle: real parsed rows --------------------------------------------------------------------

test("oracle: parsed fixture rows round-trip", oracleOptions, async () => {
  assert.ok(goldenReady);
  for (const file of ["affiliate_orders_generated-many.xlsx", "affiliate_orders_synthetic-rows.xlsx", "affiliate_orders_e2e-sample.xlsx"]) {
    const { rows } = await readXlsx(new Uint8Array(readFileSync(`${GOLDEN}${file}`)), "ACC1");
    const stored = rows.filter((r) => !r._rejected).map(toOrderRow);
    assert.ok(stored.length > 0, file);
    assert.deepStrictEqual(decodeAll(encodeChunks(stored)), stored, file);
    assert.deepStrictEqual(decodeAll(encodeChunks(stored, 8000)), stored, file);
  }
});
