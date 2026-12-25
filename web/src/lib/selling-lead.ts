// LIVE against video, for the engine and the panel: apart from the engine so the page does not carry it. Runs under `node --test`.
import type { ComparedProduct } from "./engine/live-sessions.ts";

/** Under this many orders on a side, its figure says more about one lucky content than about the way of selling. */
export const MIN_COMPARE_ORDERS = 3;
/** Under this many times, the two ways are called about the same. */
const CLOSE_LEAD = 1.2;

/**
 * Which way earns more per content. `side` null = about the same; `times` is cut to one decimal, never rounded up, and is
 * null when a side earned nothing or less. null = neither side earned, so nothing is claimed.
 */
export function sellingLead({ live, video }: Pick<ComparedProduct, "live" | "video">): { side: "live" | "video" | null; times: number | null } | null {
  const perLive = live.actual_commission / live.contents;
  const perVideo = video.actual_commission / video.contents;
  const high = Math.max(perLive, perVideo);
  const low = Math.min(perLive, perVideo);
  if (high <= 0) return null;
  const side = perLive > perVideo ? "live" : "video";
  if (low <= 0) return { side, times: null };
  if (high / low < CLOSE_LEAD) return { side: null, times: null };
  return { side, times: Math.floor((high / low) * 10 + 1e-9) / 10 };
}
