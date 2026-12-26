// Zero-dependency: runs under `node --test`. The ladder of lifetime commission, in VND.
const MILLION = 1_000_000;
export const MILESTONES = [1, 5, 10, 20, 50, 100, 200, 500, 1_000, 2_000, 5_000, 10_000, 20_000, 50_000].map((value) => value * MILLION);

// Sums of the same numbers in another order may differ in the last bits.
const EPSILON = 0.005;

export const reached = (total: number, step: number) => total >= step - EPSILON;

/** The first step not reached yet; null past the top of the ladder. */
export const nextMilestone = (total: number) => MILESTONES.find((step) => !reached(total, step)) ?? null;

/** The highest step that `after` reaches and `before` did not; null when there is none. */
export const milestonePassed = (before: number, after: number) => MILESTONES.findLast((step) => reached(after, step) && !reached(before, step)) ?? null;
