// What one TikTok video earned, matched by the content id of the order export. Not part of the Python oracle.
import type { ReportModel } from "./report-model.ts";

export interface VideoEarnings {
  /** Distinct orders with at least one line that still counts; 0 = every order was refunded or refused. */
  orders: number;
  settled_commission: number;
  pending_commission: number;
}

/** By content id. A video without any imported line is absent: that is unknown, not zero. */
export function sampleEarnings(model: ReportModel, contentIds: readonly string[]): Record<string, VideoEarnings> {
  const found = new Map(contentIds.map((id) => [id, { seen: false, orders: new Set<number>(), settled: 0, pending: 0 }]));
  for (const line of model.lines) {
    const video = line.content_id === null ? undefined : found.get(line.content_id);
    if (!video) continue;
    video.seen = true;
    if (line.ineligible) continue;
    video.orders.add(line.order_no);
    if (line.status === "settled") video.settled += line.actual_commission;
    else video.pending += line.actual_commission;
  }
  return Object.fromEntries([...found].filter(([, video]) => video.seen).map(([id, video]) => [id, { orders: video.orders.size, settled_commission: video.settled, pending_commission: video.pending }]));
}
