// Shared helpers of the engine tests; not a test file itself (`test:engine` runs *.test.mjs only).
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, sep } from "node:path";
import { gunzipSync } from "node:zlib";

import { toOrderRow } from "./fold.ts";
import { readXlsx } from "./parser.ts";

/**
 * What the Python parser and reports produced for the fixture workbooks before v3.2 removed that code, frozen in
 * golden.json.gz (file name -> text or base64 bytes) as the oracle the engine is checked against. Each test process
 * unpacks it into its own temporary folder, so parallel test files never read a half-written file.
 */
export const GOLDEN = unpackGolden();

function unpackGolden() {
  const dir = mkdtempSync(join(tmpdir(), "engine-golden-"));
  process.on("exit", () => rmSync(dir, { recursive: true, force: true }));
  const { files } = JSON.parse(gunzipSync(readFileSync(new URL("./golden.json.gz", import.meta.url))).toString("utf8"));
  for (const [name, file] of Object.entries(files)) writeFileSync(join(dir, name), "text" in file ? file.text : Buffer.from(file.base64, "base64"));
  return dir + sep;
}

const STATUSES = ["settled", "pending", "ineligible"];

/** A stored row for `key` whose content is named by `content`: equal contents give equal rows and equal `h`. */
export function row(key, content = 0, extra = {}) {
  const level = typeof content === "number" ? content : [...content].reduce((sum, ch) => sum + ch.charCodeAt(0), 0);
  return {
    business_key: key,
    h: `h-${content}`,
    order_id: key.split("|")[1] ?? null,
    sku_id: "S-1",
    product_id: null,
    product_name: `name ${content}`,
    shop_id: null,
    shop_name: null,
    content_type: null,
    content_id: null,
    order_type: null,
    commission_type: null,
    currency: "VND",
    status: STATUSES[level % 3],
    order_date: "2026-12-01 10:15:30",
    settlement_date: null,
    gmv: 1000 * (level + 1),
    units_sold: 1,
    units_refunded: 0,
    estimated_commission: 100 * (level + 1),
    final_received: level % 2 ? null : 50 * level,
    ...extra,
  };
}

/** `rows` is a list of [key, content] pairs. */
export const batch = (id, order, rows) => ({ id, order, rows: rows.map(([key, content]) => row(key, content)) });

/** Deterministic PRNG (mulberry32), so a failing random case can be replayed. */
export function prng(seed) {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function shuffle(items, random) {
  const copy = [...items];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

const byKey = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** A fold result as plain, order-independent data (the maps and `current` sorted by key) for deepStrictEqual. */
export function plain(result) {
  return {
    current: [...result.current].sort((a, b) => byKey(a.business_key, b.business_key)),
    history: Object.fromEntries([...result.history].sort(([a], [b]) => byKey(a, b))),
    changes: Object.fromEntries([...result.changes].sort(([a], [b]) => byKey(a, b))),
  };
}

const parsed = new Map();

/** The accepted rows of an oracle workbook as stored order lines, parsed once per (file, account). */
export async function loadRows(file, account) {
  const id = `${file}\0${account}`;
  if (!parsed.has(id)) {
    const { rows } = await readXlsx(new Uint8Array(readFileSync(`${GOLDEN}${file}`)), account);
    parsed.set(id, rows.filter((r) => !r._rejected).map(toOrderRow));
  }
  return parsed.get(id);
}

/**
 * Deep equality of two JSON values under the comparison policy: money, counts, dates and text exactly, a non-integer
 * (a rate) within 1e-9. A NaN or Infinity in `actual` is a failure, not a null.
 */
export function assertSameJson(actual, expected, path = "$") {
  const fail = (why) => assert.fail(`${path}: ${why}\n  actual:   ${JSON.stringify(actual)?.slice(0, 300)}\n  expected: ${JSON.stringify(expected)?.slice(0, 300)}`);
  if (typeof actual === "number" && !Number.isFinite(actual)) fail("not a finite number");
  if (typeof expected === "number") {
    if (typeof actual !== "number") fail("not a number");
    if (Number.isInteger(expected) || Number.isInteger(actual)) {
      if (actual !== expected) fail("numbers differ");
    } else if (Math.abs(actual - expected) > 1e-9) fail("rates differ by more than 1e-9");
    return;
  }
  if (expected === null || typeof expected !== "object") {
    if (actual !== expected) fail("values differ");
    return;
  }
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) fail("not an array");
    if (actual.length !== expected.length) fail(`length ${actual.length} != ${expected.length}`);
    expected.forEach((item, index) => assertSameJson(actual[index], item, `${path}[${index}]`));
    return;
  }
  if (actual === null || typeof actual !== "object" || Array.isArray(actual)) fail("not an object");
  const keys = (object) => Object.keys(object).filter((key) => object[key] !== undefined).sort();
  assert.deepStrictEqual(keys(actual), keys(expected), `${path}: keys differ`);
  for (const key of keys(expected)) assertSameJson(actual[key], expected[key], `${path}.${key}`);
}
