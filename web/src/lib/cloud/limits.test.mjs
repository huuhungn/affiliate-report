import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import { createAccount } from "./commands.ts";
import { MAX_SHARD_BATCHES } from "./entries.ts";
import { claimStep } from "./importer.ts";
import { MAX_ACCOUNTS } from "./settings-model.ts";

const keys = (count) => Object.fromEntries(Array.from({ length: count }, (_, i) => [`K${i}`, {}]));

test("the client limits are the ones the rules enforce", async () => {
  const rules = await readFile(new URL("../../../../firestore.rules", import.meta.url), "utf8");
  assert.match(rules, new RegExp(`data\\(\\)\\.batches\\.size\\(\\) <= ${MAX_SHARD_BATCHES};`));
  assert.match(rules, new RegExp(`optMap\\(data\\(\\), 'accounts', ${MAX_ACCOUNTS}\\)`));
});

test("one account too many is refused by name before anything is written", async () => {
  const store = { settings: async () => ({ accounts: keys(MAX_ACCOUNTS) }) };
  await assert.rejects(createAccount(store, { code: "NEW", display_name: "New" }), { message: new RegExp(`tối đa ${MAX_ACCOUNTS} account`) });
});

test("one import too many in an account's year is refused by name before anything is written", async () => {
  const claim = (batches, batchId) => {
    const doc = { exists: () => true, data: () => ({ schema: 1, batches }) };
    const none = { exists: () => false, data: () => undefined };
    const writes = [];
    const tx = { get: async (id) => (id === "SHOP_2026" ? doc : none), updateFields: (...args) => writes.push(args), setWhole: (...args) => writes.push(args) };
    const base = { attemptId: "a", plannedChunkCount: 1, chunkCount: 0 };
    const done = claimStep(tx, { refs: { shard: (id) => id } }, { account: "SHOP", batchId, attemptId: "a", clock: Date.UTC(2026, 5, 1), base, repair: false });
    return done.then(() => writes.length);
  };
  const full = keys(MAX_SHARD_BATCHES);
  await assert.rejects(claim(full, "new"), { message: new RegExp(`${MAX_SHARD_BATCHES} lần nhập`) });
  // A file that already has its entry takes no new place.
  assert.equal(await claim({ ...full, K0: { state: "undone", attemptId: "old", plannedChunkCount: 1, chunkCount: 1, order: 1 } }, "K0"), 1);
});
