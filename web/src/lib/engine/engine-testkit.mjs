// Shared helpers of the engine tests; not a test file itself (`test:engine` runs *.test.mjs only).
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

export const GOLDEN = fileURLToPath(new URL("../../../.engine-golden/", import.meta.url));
export const ORACLE_REQUIRED = process.env.ENGINE_ORACLE === "1";
export const goldenReady = existsSync(`${GOLDEN}fold-cases.json`);
export const oracleOptions = goldenReady
  ? {}
  : { skip: `engine oracle skipped: ${GOLDEN} is missing; run \`python -m scripts.dev.export_golden --out web/.engine-golden\` first` };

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
