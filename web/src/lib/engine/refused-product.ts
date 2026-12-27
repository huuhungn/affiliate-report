// The product the dashboard warns about. Not part of the Python oracle, so it sits beside the analytics answer.
import { DECIDED_STATUSES, MIN_RATIO, mostRefusedProduct } from "../refusals.ts";
import { filterLines, refunded, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";

/**
 * The product that lost far more of its decided lines (refused, or every unit refunded and nothing paid) than the
 * scope as a whole. Every product is judged: one that loses everything earns nothing and is in no ranking.
 *
 * Orders are refused long before the rest settle, so the decided share of a product still selling says nothing yet:
 * it is judged only when the lines already lost are also far above the usual share of all its lines.
 */
export function refusedProduct(model: ReportModel, request: Request) {
  const { query } = scope(model, request);
  // A status filter leaves only some of the decided lines, so there is no share to compare.
  if (query.statuses?.length) return null;
  const products = new Map<string, { id: string; label: string; at: string; total: number; pending: number; decided: number; lost: number; refunded: number; lost_commission: number; unestimated: number }>();
  let total = 0, decided = 0, lost = 0;
  for (const line of filterLines(model.lines, query)) {
    const judged = DECIDED_STATUSES.includes(line.status);
    const returned = refunded(line);
    const gone = judged && (returned || line.ineligible);
    total++;
    if (judged) decided++;
    if (gone) lost++;
    if (!line.product_id) continue;
    let product = products.get(line.product_id);
    if (!product) products.set(line.product_id, (product = { id: line.product_id, label: "", at: "", total: 0, pending: 0, decided: 0, lost: 0, refunded: 0, lost_commission: 0, unestimated: 0 }));
    const at = line.order_date ?? "";
    if (at >= product.at) Object.assign(product, { at, label: line.product_name || line.product_id });
    product.total++;
    if (line.status === "pending") product.pending++;
    if (judged) product.decided++;
    if (!gone) continue;
    product.lost++;
    product.lost_commission += line.estimated_commission;
    if (!line.estimated_commission) product.unestimated++;
    if (returned) product.refunded++;
  }
  const overall = decided ? lost / decided : null;
  const early = [...products.values()].filter((product) => product.lost / product.total >= MIN_RATIO * (lost / total));
  const worst = mostRefusedProduct(early, overall);
  if (!worst) return null;
  const { id, label, pending } = worst;
  // null when a lost line has no estimate in the export: a sum without it would understate what was at stake.
  return { id, label, pending, decided: worst.decided, lost: worst.lost, refunded: worst.refunded, lost_commission: worst.unestimated ? null : worst.lost_commission, overall_rate: overall! };
}
