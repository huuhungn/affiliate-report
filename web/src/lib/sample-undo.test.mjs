import assert from "node:assert/strict";
import test from "node:test";

import { sampleUpdate, applyFields, toSampleTask } from "./cloud/sample-model.ts";
import { changedSince, hasChanges, undoFields } from "./sample-undo.ts";

const NOW = Date.parse("2026-12-26T05:00:00Z");
const at = (value) => (value ? { toMillis: () => Date.parse(value) } : null);
const doc = (task) => ({ account: task.account, productName: task.product_name, deadlineAt: at(task.deadline_at), status: task.status, extended: task.extended, videoUrl: task.video_url, note: task.note, postedAt: at(task.posted_at), clientUpdatedAt: at("2026-12-26T00:00:00Z") });
const save = (task, changes) => toSampleTask(task.id, applyFields(doc(task), sampleUpdate(doc(task), changes, NOW, new Set(["A", "B"]))));

const todo = { id: 1, account: "A", product_name: "Fan", deadline_at: "2026-12-30T16:59:00Z", status: "todo", extended: false, video_url: null, note: null, posted_at: null };
const posted = { ...todo, status: "posted", posted_at: "2026-12-25T03:00:00Z", video_url: "https://www.tiktok.com/@a/video/1", note: "blue" };

for (const [name, before, changes] of [
  ["a return", todo, { status: "posted", posted_at: "2026-12-26T01:00:00Z", video_url: "https://www.tiktok.com/@a/video/2" }],
  ["a corrected posting time", posted, { status: "posted", posted_at: "2026-12-24T01:00:00Z" }],
  ["a move back to unreturned", posted, { status: "todo", video_url: "" }],
  ["an edit of every field", posted, { account: "B", product_name: "Lamp", deadline_at: "2027-01-05T16:59:00Z", extended: true, note: "" }],
]) {
  test(`undoing ${name} gives back the sample as it was`, () => {
    const after = save(before, changes);
    assert.notDeepEqual(after, before);
    assert.deepEqual(save(after, undoFields({ before, after })), before);
  });
}

test("an undo sends only what the step changed and leaves a newer edit alone", () => {
  const after = { ...todo, note: "red" };
  assert.deepEqual(undoFields({ before: todo, after }), { note: "" });
  assert.equal(changedSince({ before: todo, after }, { ...after, product_name: "Renamed elsewhere" }), false);
  assert.equal(changedSince({ before: todo, after }, { ...after, note: "green" }), true);
  assert.equal(hasChanges({ before: todo, after: { ...todo } }), false);
});

test("an added sample is only taken back while untouched, a deleted one always", () => {
  assert.equal(changedSince({ before: null, after: todo }, todo), false);
  assert.equal(changedSince({ before: null, after: todo }, { ...todo, note: "used" }), true);
  assert.equal(changedSince({ before: todo, after: null }, undefined), false);
});
