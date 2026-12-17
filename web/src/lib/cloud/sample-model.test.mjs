import assert from "node:assert/strict";
import test from "node:test";

import { CloudError, applyFields, cleanName, cleanUrl, parseWithOffset, sampleUpdate, toSampleTask } from "./sample-model.ts";

const ts = (ms) => ({ toMillis: () => ms });
const doc = { account: "A", productName: "Áo", deadlineAt: ts(Date.UTC(2026, 11, 20, 3)), status: "todo", extended: false, clientUpdatedAt: ts(1) };
const NOW = Date.UTC(2026, 11, 17, 10, 0, 0, 500);
const known = new Set(["A", "B"]);

test("names collapse whitespace and are required", () => {
  assert.equal(cleanName("  Áo   thun \n đỏ "), "Áo thun đỏ");
  assert.throws(() => cleanName("   "), CloudError);
  assert.throws(() => cleanName("x".repeat(201)), /tối đa 200/);
});

test("a video link must be http(s) and an empty one clears the field", () => {
  assert.equal(cleanUrl(""), null);
  assert.equal(cleanUrl(" https://t.co/x "), "https://t.co/x");
  assert.throws(() => cleanUrl("javascript:alert(1)"), /https/);
});

test("a deadline needs an offset", () => {
  assert.equal(parseWithOffset("2026-12-20T10:00:00+07:00"), Date.UTC(2026, 11, 20, 3));
  assert.throws(() => parseWithOffset("2026-12-20T10:00:00"), /múi giờ/);
});

test("the SampleTask keeps the legacy shape: ISO with Z, filmed never appears", () => {
  assert.deepEqual(toSampleTask(7, { ...doc, status: "filmed" }), { id: 7, account: "A", product_name: "Áo", deadline_at: "2026-12-20T03:00:00Z", status: "todo", extended: false, video_url: null, note: null, posted_at: null });
});

test("marking posted stamps the posting time in whole seconds, and back to todo clears it", () => {
  const posted = sampleUpdate(doc, { status: "posted" }, NOW, known);
  assert.deepEqual(posted, { status: "posted", postedAt: Math.floor(NOW / 1000) * 1000 });
  const back = sampleUpdate({ ...doc, status: "posted", postedAt: ts(5) }, { status: "todo" }, NOW, known);
  assert.deepEqual(back, { status: "todo", postedAt: null });
});

test("a posting time needs a posted sample and cannot be in the future", () => {
  assert.throws(() => sampleUpdate(doc, { posted_at: "2026-12-17T10:00:00Z" }, NOW, known), /đã đăng/);
  assert.throws(() => sampleUpdate({ ...doc, status: "posted" }, { posted_at: "2026-12-17T11:00:00Z" }, NOW, known), /tương lai/);
  assert.deepEqual(sampleUpdate({ ...doc, status: "posted" }, { posted_at: "2026-12-17T09:00:00Z" }, NOW, known), { postedAt: Date.UTC(2026, 11, 17, 9) });
});

test("moving to an unknown account is refused, a status other than todo or posted too", () => {
  assert.throws(() => sampleUpdate(doc, { account: "Z" }, NOW, known), /denied/);
  assert.throws(() => sampleUpdate(doc, { status: "filmed" }, NOW, known), /Trạng thái/);
});

test("applyFields gives the optimistic document", () => {
  const next = applyFields(doc, { note: "x", postedAt: 5_000, status: "posted" });
  assert.equal(next.note, "x");
  assert.equal(next.postedAt.toMillis(), 5_000);
  assert.equal(toSampleTask(1, next).posted_at, "1970-01-01T00:00:05Z");
});
