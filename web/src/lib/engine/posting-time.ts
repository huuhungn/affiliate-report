// Whether the videos posted in one part of the day really earned more than the others. Not part of the Python oracle.
import { compareText, median } from "./report-model.ts";

/** On each side of the comparison. */
const MIN_VIDEOS = 10;
const MIN_LEAD = 1.25;
/**
 * One-sided 1% for each group: with four groups 1 to 4 answers in 100 are chance. A fixed lead alone gave 11 to 75.
 * shortcut: videos count as independent; five a day in one part, days much alike, gives 14. Group them by day if that habit is common.
 */
const MIN_Z = 2.33;
/** A video is measured against itself and this many posted before and after it. */
const NEAR = 10;

export interface PostedVideo {
  slot: number;
  posted_at: string;
  earned: number;
}

/** The slot that is surest to be better, which is not always the one with the highest median. */
export interface BestSlot {
  index: number;
  videos: number;
  /** The videos of all other slots. */
  others: number;
  /** Median of its videos. */
  actual_commission: number;
  /** How many times the median of the others. */
  lead: number;
}

/** The share of `values` below `value`, an equal one counting half. */
const standing = (value: number, values: readonly number[]) => values.reduce((sum, other) => sum + (value > other ? 1 : value === other ? 0.5 : 0), 0) / values.length;

/** Mann-Whitney U of each slot against all others, as a z score: how surely its videos rank above theirs. */
function rankLeads(ranked: readonly { slot: number; value: number }[]) {
  const sorted = [...ranked].sort((a, b) => a.value - b.value);
  const sums = new Map<number, { count: number; ranks: number }>();
  for (let from = 0, to = 0; from < sorted.length; from = to) {
    while (to < sorted.length && sorted[to].value === sorted[from].value) to++;
    for (const { slot } of sorted.slice(from, to)) {
      const sum = sums.get(slot) ?? { count: 0, ranks: 0 };
      sums.set(slot, { count: sum.count + 1, ranks: sum.ranks + (from + 1 + to) / 2 });
    }
  }
  return new Map([...sums].map(([slot, { count, ranks }]) => {
    const pairs = count * (sorted.length - count);
    return [slot, (ranks - (count * (count + 1)) / 2 - pairs / 2) / Math.sqrt((pairs * (sorted.length + 1)) / 12)];
  }));
}

/** The slot whose videos earned clearly more than all others together; null when the past does not say. */
export function bestSlot(videos: readonly PostedVideo[]): BestSlot | null {
  const byDate = [...videos].sort((a, b) => compareText(a.posted_at, b.posted_at));
  // Against the videos of the same weeks: an account that grows must not credit the hour it later switched to.
  const leads = rankLeads(byDate.map(({ slot, earned }, at) => {
    const from = Math.max(Math.min(at - NEAR, byDate.length - 2 * NEAR - 1), 0);
    return { slot, value: standing(earned, byDate.slice(from, from + 2 * NEAR + 1).map((near) => near.earned)) };
  }));
  let best: BestSlot | null = null;
  let bestZ = MIN_Z;
  for (const [index, z] of leads) {
    if (z < bestZ) continue;
    const own = videos.filter(({ slot }) => slot === index).map(({ earned }) => earned);
    const others = videos.filter(({ slot }) => slot !== index).map(({ earned }) => earned);
    if (own.length < MIN_VIDEOS || others.length < MIN_VIDEOS) continue;
    const usual = median(others);
    const actual_commission = median(own);
    if (usual <= 0 || actual_commission < MIN_LEAD * usual) continue;
    bestZ = z;
    best = { index, videos: own.length, others: others.length, actual_commission, lead: actual_commission / usual };
  }
  return best;
}
