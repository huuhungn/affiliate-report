import assert from "node:assert/strict";
import test from "node:test";
import { heartbeatDue, HEARTBEAT_INTERVAL_MS } from "./devices.ts";

test("heartbeat is due on first use, after a day, or after a clock correction", () => {
  const now = 2 * HEARTBEAT_INTERVAL_MS;
  assert.equal(heartbeatDue(null, now), true);
  assert.equal(heartbeatDue(String(now), now), false);
  assert.equal(heartbeatDue(String(now - HEARTBEAT_INTERVAL_MS + 1), now), false);
  assert.equal(heartbeatDue(String(now - HEARTBEAT_INTERVAL_MS), now), true);
  assert.equal(heartbeatDue(String(now + 1), now), true);
  assert.equal(heartbeatDue("invalid", now), true);
});
