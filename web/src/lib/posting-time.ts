// Zero-dependency: runs under `node --test`. The slots come from videoLife; this file only names one, or none.
import type { PostingSlot } from "./engine/video-life.ts";

/** In the order of `VideoLife.dayparts`. */
export const DAYPARTS = ["Đêm, 0–6 giờ", "Sáng, 6–12 giờ", "Chiều, 12–18 giờ", "Tối, 18–24 giờ"];

/** A slot is compared from 3 videos on; telling someone when to post asks for more. */
const MIN_VIDEOS = 5;
const MIN_LEAD = 1.25;

export interface BestSlot {
  index: number;
  videos: number;
  actual_commission: number;
  /** How many times the second best. */
  lead: number;
}

/** The slot that earned clearly more than every other one; null when the past does not say. */
export function bestSlot(slots: readonly PostingSlot[]): BestSlot | null {
  const [best, second] = slots
    .flatMap(({ videos, actual_commission }, index) => (actual_commission && actual_commission > 0 ? [{ index, videos, actual_commission }] : []))
    .sort((a, b) => b.actual_commission - a.actual_commission);
  if (!second || best.videos < MIN_VIDEOS) return null;
  const lead = best.actual_commission / second.actual_commission;
  return lead >= MIN_LEAD ? { ...best, lead } : null;
}
