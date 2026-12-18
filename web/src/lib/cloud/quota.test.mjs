import assert from "node:assert/strict";
import test from "node:test";
import { quotaResetAt, quotaResetText } from "./store.ts";

test("quota resets at the next Pacific midnight, shown in Vietnam time", () => {
  // Winter (PST, UTC-8): midnight Pacific is 08:00 UTC, 15:00 in Vietnam.
  const winter = Date.UTC(2026, 11, 18, 3, 30, 12, 345);
  assert.equal(quotaResetAt(winter), Date.UTC(2026, 11, 18, 8));
  assert.equal(quotaResetText(winter), "15:00");
  // Just after midnight Pacific: the next reset is a day later.
  assert.equal(quotaResetAt(Date.UTC(2026, 11, 18, 8, 0, 1)), Date.UTC(2026, 11, 19, 8));
  // Summer (PDT, UTC-7): 07:00 UTC, 14:00 in Vietnam.
  const summer = Date.UTC(2026, 6, 1, 20);
  assert.equal(quotaResetAt(summer), Date.UTC(2026, 6, 2, 7));
  assert.equal(quotaResetText(summer), "14:00");
});
