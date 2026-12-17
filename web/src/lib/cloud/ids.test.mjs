import assert from "node:assert/strict";
import test from "node:test";

import { batchIdFor, newAttemptId } from "./ids.ts";

test("a batch id is the uuid5 Python's import_batch_sync_id returns (values computed with uuid.uuid5)", async () => {
  assert.equal(await batchIdFor("SARAH.REIGN", "ABCDEF0123"), "558b5da7-8a1c-5c22-bda2-dcc2873ea8c8");
  assert.equal(await batchIdFor(" acc ", "0".repeat(64)), "37456d1a-6721-558f-85d1-0f14d0c127a6");
});

test("an attempt id fits the chunk id rule of the Security Rules", () => {
  for (let i = 0; i < 50; i++) assert.match(newAttemptId(), /^[a-z0-9]{8}$/);
});
