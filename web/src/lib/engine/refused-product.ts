// The product the dashboard warns about. Not part of the Python oracle, so it sits beside the analytics answer.
import { DECIDED_STATUSES, mostRefusedProduct } from "../refusals.ts";
import { filterLines, refunded, type ReportModel } from "./report-model.ts";
import { scope, type Request } from "./reports.ts";

/**
 * The product that lost far more of its decided lines (refused, or every unit refunded and nothing paid) than the
 * scope as a whole. Every product is judged: one that loses everything earns nothing and is in no ranking.
 */
export function refusedProduct(model: ReportModel, request: Request) {
  const { query } = scope(model, request);
  // A status filter leaves only some of the decided lines, so there is no share to compare.
  if (query.statuses?.length) return null;
  const products = new Map<string, { id: string; label: string; at: string; decided: number; lost: number; refunded: number; lost_commission: number }>();
  let decided = 0, lost = 0;
  for (const line of filterLines(model.lines, query)) {
    if (!DECIDED_STATUSES.includes(line.status)) continue;
    const returned = refunded(line);
    const gone = returned || line.ineligible;
    decided++;
    if (gone) lost++;
    if (!line.product_id) continue;
    let product = products.get(line.product_id);
    if (!product) products.set(line.product_id, (product = { id: line.product_id, label: "", at: "", decided: 0, lost: 0, refunded: 0, lost_commission: 0 }));
    const at = line.order_date ?? "";
    if (at >= product.at) Object.assign(product, { at, label: line.product_name || line.product_id });
    product.decided++;
    if (!gone) continue;
    product.lost++;
    product.lost_commission += line.estimated_commission;
    if (returned) product.refunded++;
  }
  const overall = decided ? lost / decided : null;
  const worst = mostRefusedProduct([...products.values()], overall);
  if (!worst) return null;
  const { id, label, lost_commission } = worst;
  // null: the export carries no estimate on these lines, and "0" would say nothing was at stake.
  return { id, label, decided: worst.decided, lost: worst.lost, refunded: worst.refunded, lost_commission: lost_commission || null, overall_rate: overall! };
}
