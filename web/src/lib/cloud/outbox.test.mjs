import assert from "node:assert/strict";
import test from "node:test";

import { Outbox, judge } from "./outbox.ts";

const memory = () => {
  const map = new Map();
  return { getItem: (k) => map.get(k) ?? null, setItem: (k, v) => map.set(k, v), removeItem: (k) => map.delete(k) };
};

test("a later edit of one sample merges into its pending entry and keeps the newest clock", () => {
  const outbox = new Outbox(memory(), "k");
  outbox.put("s", { note: "a", extended: false }, 10);
  outbox.put("s", { note: "b" }, 20);
  assert.deepEqual(outbox.list(), [{ id: "s", fields: { note: "b", extended: false }, clientUpdatedAt: 20, status: "pending" }]);
});

test("an ack clears only the writes it covers", () => {
  const outbox = new Outbox(memory(), "k");
  outbox.put("s", { note: "b" }, 20);
  outbox.ack("s", 10);
  assert.equal(outbox.pending().length, 1);
  outbox.ack("s", 20);
  assert.equal(outbox.list().length, 0);
});

test("a rejected entry stays listed until it is dismissed, and survives a restart of the Outbox object", () => {
  const storage = memory();
  const outbox = new Outbox(storage, "k");
  outbox.put("s", { note: "b" }, 20);
  outbox.reject("s", "stale");
  assert.equal(new Outbox(storage, "k").list()[0].status, "rejected");
  assert.equal(new Outbox(storage, "k").pending().length, 0);
  outbox.dismiss("s");
  assert.equal(new Outbox(storage, "k").list().length, 0);
});

test("corrupt storage reads as empty", () => {
  const storage = memory();
  storage.setItem("k", "{nope");
  assert.deepEqual(new Outbox(storage, "k").list(), []);
});

const edit = { id: "s", fields: { note: "mine" }, clientUpdatedAt: 100, status: "pending" };

test("judge: the server holds the same fields, a newer value, a tombstone, nothing, or is behind", () => {
  assert.deepEqual(judge(edit, { status: "todo", clientUpdatedAt: 100, fields: { note: "mine" } }), { kind: "match" });
  assert.deepEqual(judge(edit, { status: "todo", clientUpdatedAt: 200, fields: { note: "mine" } }), { kind: "match" });
  assert.equal(judge(edit, { status: "todo", clientUpdatedAt: 200, fields: { note: "theirs" } }).kind, "rejected");
  assert.equal(judge(edit, { status: "deleted", clientUpdatedAt: 50, fields: {} }).kind, "rejected");
  assert.equal(judge(edit, null).kind, "rejected");
  assert.equal(judge(edit, { status: "todo", clientUpdatedAt: 50, fields: { note: "old" } }).kind, "behind");
});

test("judge: a queued create that never reached the server is behind, and a queued delete matches a tombstone", () => {
  assert.equal(judge({ ...edit, fields: { note: "n", createdAt: 1 } }, null).kind, "behind");
  assert.equal(judge({ ...edit, fields: { status: "deleted" } }, { status: "deleted", clientUpdatedAt: 100, fields: { status: "deleted" } }).kind, "match");
  assert.equal(judge({ ...edit, fields: { note: null } }, { status: "todo", clientUpdatedAt: 100, fields: {} }).kind, "match");
});
