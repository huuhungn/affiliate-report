import assert from "node:assert/strict";
import test from "node:test";

import { DELETED, Outbox, SettingsJournal, judge, settingsMatch } from "./outbox.ts";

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

test("a settings journal entry matches the document when every written field is there, whatever the key order", () => {
  const entry = { id: "e", writes: [[["targets", "A", "2026-12"], { value: 5, at: 1 }], [["views", "v"], DELETED]] };
  assert.equal(settingsMatch({ targets: { A: { "2026-12": { at: 1, value: 5 } } } }, entry), true);
  assert.equal(settingsMatch({ targets: { A: { "2026-12": { at: 1, value: 6 } } } }, entry), false);
  assert.equal(settingsMatch({ targets: { A: { "2026-12": { at: 1, value: 5 } } }, views: { v: {} } }, entry), false, "a deleted field must be gone");
  assert.equal(settingsMatch(undefined, entry), false);
});

test("the settings journal keeps unacknowledged writes, drops acknowledged ones and survives a new instance", () => {
  const storage = memory();
  const journal = new SettingsJournal(storage, "j");
  journal.put({ id: "1", writes: [] });
  journal.put({ id: "2", writes: [] });
  journal.ack("1");
  assert.deepEqual(new SettingsJournal(storage, "j").list().map((e) => e.id), ["2"]);
  journal.ack("2");
  assert.equal(storage.getItem("j"), null);
});

test("a setting this device wrote again later is not reported as lost", () => {
  const first = { id: "1", writes: [[["targets", "A", "2026-12"], { value: 5 }]] };
  const again = { id: "2", writes: [[["targets", "A", "2026-12"], { value: 6 }]] };
  const other = { id: "3", writes: [[["targets", "B", "2026-12"], { value: 6 }]] };
  const server = { targets: { A: { "2026-12": { value: 6 } } } };
  assert.equal(settingsMatch(server, first, [again]), true);
  assert.equal(settingsMatch(server, first, [other]), false, "another account's KPI replaces nothing");
  assert.equal(settingsMatch(server, first, [{ id: "4", writes: [[["targets", "A"], DELETED]] }]), true, "nor is one whose parent was removed later");
  assert.equal(settingsMatch(server, again, []), true);
  const created = { id: "5", writes: [[["views", "v"], { name: "V", isDefault: true }]] };
  const changed = { id: "6", writes: [[["views", "v", "isDefault"], false]] };
  assert.equal(settingsMatch({ views: { v: { name: "V", isDefault: false } } }, created, [changed]), true, "a part written later is expected in its newer form");
  assert.equal(settingsMatch({ views: { v: { isDefault: false } } }, created, [changed]), false, "the rest of the lost view is still reported");
});
