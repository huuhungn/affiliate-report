// Each pasted sample name against how that product did before. Not part of the Python oracle.
import { mostRefusedProduct } from "../refusals.ts";
import { productNameKey } from "../samples.ts";
import { importCoverage } from "./analytics.ts";
import { refunded } from "./race.ts";
import { addDays, type ReportModel } from "./report-model.ts";

/** A returned sample is empty only when this many days after its return are imported and past. */
export const EMPTY_DAYS = 30;
export const MIN_EMPTY_SAMPLES = 2;
export const MIN_SELLING_ORDERS = 3;

export interface SampleCheck {
  name: string;
  verdict: "refused" | "nothing" | "sells" | "unclear";
  /** Distinct accepted orders: settled or pending, not fully refunded. */
  orders: number;
  commission: number;
  /** Settled or ineligible lines. */
  decided: number;
  /** Of those, ineligible or fully refunded. */
  lost: number;
  /** The same share over all products, null without a decided line. */
  usual_lost: number | null;
  last_order: string | null;
  empty_samples: number;
}

export interface CheckedReturn {
  account: string;
  product_name: string;
  posted_day: string;
}

/** One answer per distinct name (`productNameKey`, never a near match), in the order first given. */
export function sampleCheck(model: ReportModel, accounts: readonly string[], names: readonly string[], returned: readonly CheckedReturn[], today: string): SampleCheck[] {
  const found = new Map<string, { name: string; orders: Set<number>; sellers: Set<string>; commission: number; decided: number; lost: number; last_order: string | null; empty_samples: number }>();
  for (const name of names) {
    const key = productNameKey(name);
    if (key && !found.has(key)) found.set(key, { name, orders: new Set(), sellers: new Set(), commission: 0, decided: 0, lost: 0, last_order: null, empty_samples: 0 });
  }
  if (!found.size) return [];
  const scope = new Set(accounts);
  const keys = new Map<string, string>(); // few names, many lines: each is normalized once
  let decided = 0, lost = 0;
  for (const line of model.lines) {
    if (!scope.has(line.account) || line.status === "unknown") continue;
    const gone = line.ineligible || refunded(line);
    const settled = line.ineligible || line.status === "settled";
    if (settled) {
      decided++;
      if (gone) lost++;
    }
    if (line.product_name === null) continue;
    let key = keys.get(line.product_name);
    if (key === undefined) keys.set(line.product_name, key = productNameKey(line.product_name));
    const product = found.get(key);
    if (!product) continue;
    if (settled) {
      product.decided++;
      if (gone) product.lost++;
    }
    if (gone) continue;
    product.orders.add(line.order_no);
    product.sellers.add(line.account);
    product.commission += line.actual_commission;
    if (line.day !== null && (product.last_order === null || line.day > product.last_order)) product.last_order = line.day;
  }

  for (const sample of returned) {
    const product = found.get(productNameKey(sample.product_name));
    if (!product || !scope.has(sample.account) || product.sellers.has(sample.account)) continue;
    const end = addDays(sample.posted_day, EMPTY_DAYS);
    if (end > today) continue;
    const [span] = importCoverage(model, [sample.account], sample.posted_day, end).get(sample.account)!;
    if (span && span[0] === sample.posted_day && span[1] === end) product.empty_samples++;
  }

  const usual_lost = decided ? lost / decided : null;
  return [...found].map(([key, product]) => {
    const { name, commission, decided, lost, last_order, empty_samples } = product;
    const orders = product.orders.size;
    const row = { id: key, label: name, order_lines: decided, ineligible_rate: decided ? lost / decided : null };
    const verdict = mostRefusedProduct([row], usual_lost) ? "refused"
      : empty_samples >= MIN_EMPTY_SAMPLES ? "nothing"
      : orders >= MIN_SELLING_ORDERS ? "sells" : "unclear";
    return { name, verdict, orders, commission, decided, lost, usual_lost, last_order, empty_samples };
  });
}
