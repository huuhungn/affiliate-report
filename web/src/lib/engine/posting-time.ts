// Whether one group of videos really earned more than the others. Not part of the Python oracle.
import { median } from "./report-model.ts";

/** On each side of the comparison. */
const MIN_VIDEOS = 10;
const MIN_LEAD = 1.25;
/** One-sided 1% for each group. With four equal groups about 4 answers in 100 are chance; a fixed lead alone gave 11 to 75. */
const MIN_Z = 2.33;

export interface BestSlot {
  index: number;
  videos: number;
  /** The videos of all other groups. */
  others: number;
  /** Median of its videos. */
  actual_commission: number;
  /** How many times the median of the others. */
  lead: number;
}

/** Mann-Whitney U as a z score: how surely a value of `a` beats one of `b`, whatever the few biggest are. */
function rankLead(a: readonly number[], b: readonly number[]) {
  let wins = 0;
  for (const x of a) for (const y of b) wins += x > y ? 1 : x === y ? 0.5 : 0;
  const pairs = a.length * b.length;
  return (wins - pairs / 2) / Math.sqrt((pairs * (a.length + b.length + 1)) / 12);
}

/** The group whose videos earned clearly more than all others together; null when the past does not say. */
export function bestSlot(groups: readonly (readonly number[])[]): BestSlot | null {
  let best: BestSlot | null = null;
  let bestZ = MIN_Z;
  groups.forEach((group, index) => {
    const others = groups.flatMap((other, at) => (at === index ? [] : other));
    if (group.length < MIN_VIDEOS || others.length < MIN_VIDEOS) return;
    const usual = median(others);
    const actual_commission = median(group);
    const z = rankLead(group, others);
    if (usual <= 0 || actual_commission < MIN_LEAD * usual || z < bestZ) return;
    bestZ = z;
    best = { index, videos: group.length, others: others.length, actual_commission, lead: actual_commission / usual };
  });
  return best;
}
