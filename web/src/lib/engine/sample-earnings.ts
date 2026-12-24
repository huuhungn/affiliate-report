// What one TikTok video earned, matched by the content id of the order export. Not part of the Python oracle.
import type { ReportModel } from "./report-model.ts";

export interface VideoEarnings {
  /** Distinct orders with at least one line that still counts; 0 = every order was refunded or refused. */
  orders: number;
  settled_commission: number;
  pending_commission: number;
  /** Lines whose status the export named in an unknown way: neither settled nor pending. */
  unknown_lines: number;
}

/** The account is part of the match: a file imported under an archived account too must not count twice. */
export const videoKey = (account: string, contentId: string) => `${account}|${contentId}`;

/** By `videoKey`. A video without any imported line is absent: that is unknown, not zero. */
export function sampleEarnings(model: ReportModel, videos: readonly string[]): Record<string, VideoEarnings> {
  const found = new Map(videos.map((key) => [key, { seen: false, orders: new Set<number>(), settled: 0, pending: 0, unknown: 0 }]));
  for (const line of model.lines) {
    const video = line.content_id === null ? undefined : found.get(videoKey(line.account, line.content_id));
    if (!video) continue;
    video.seen = true;
    if (line.ineligible) continue;
    video.orders.add(line.order_no);
    if (line.status === "settled") video.settled += line.actual_commission;
    else if (line.status === "pending") video.pending += line.actual_commission;
    else video.unknown++;
  }
  return Object.fromEntries([...found].filter(([, video]) => video.seen).map(([key, video]) => [key, { orders: video.orders.size, settled_commission: video.settled, pending_commission: video.pending, unknown_lines: video.unknown }]));
}
