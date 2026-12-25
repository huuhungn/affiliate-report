import assert from "node:assert/strict";
import test from "node:test";
import { MAX_DAY_NOTES, dayNoteWrite, isDay, storedDayNotes } from "./day-notes.ts";
import { DELETED, settingsMatch } from "./outbox.ts";
import { dayNotePath } from "./field-paths.ts";
import { preferences } from "./settings-model.ts";

const doc = (day_notes, prefs = {}) => ({ prefs: { ...prefs, day_notes } });

test("only a day of the calendar is a day", () => {
  for (const good of ["2028-02-29", "2016-01-01", "2099-12-31"]) assert.ok(isDay(good), good);
  for (const bad of ["2026-02-29", "2026-02-30", "2026-13-01", "2026-00-10", "2026-1-1", "0202-12-12", "2015-12-31", "2100-01-01", "12/12/2026", "2026-12-12T00:00", "", "__proto__", null, 20261212]) assert.equal(isDay(bad), false, String(bad));
});

test("a note is one trimmed field-path write of its day", () => {
  assert.deepEqual(dayNoteWrite({}, "2026-12-12", "  Chạy quảng cáo \n", 5), [["prefs", "day_notes", "2026-12-12"], { text: "Chạy quảng cáo", at: 5 }]);
});

test("a note needs a real day and 1 to 120 characters, an emoji being one", () => {
  const save = (day, text) => () => dayNoteWrite({}, day, text, 1);
  assert.throws(save("2026-02-30", "x"), { name: "CloudError", message: "Chọn một ngày hợp lệ." });
  assert.throws(save("2026-12-12", " \n "), { name: "CloudError", message: "Nhập nội dung ghi chú." });
  assert.throws(save("2026-12-12", "a".repeat(121)), { name: "CloudError", message: "Ghi chú dài tối đa 120 ký tự." });
  assert.equal(dayNoteWrite({}, "2026-12-12", "🔥".repeat(120), 1)[1].text.length, 240);
});

test("stored notes are read by day, and a malformed entry is dropped", () => {
  assert.deepEqual(storedDayNotes(doc({
    "2026-12-12": { text: "B", at: 2 },
    "2026-12-01": { text: " A ", at: 9 },
    "2026-02-30": { text: "no such day", at: 1 },
    "2026-12-02": { text: "", at: 1 },
    "2026-12-03": { text: 5, at: 1 },
    "2026-12-04": null,
    "2026-12-05": "text",
    "2026-12-06": { text: "x".repeat(121), at: 1 },
    note: { text: "x", at: 1 },
  })), [{ day: "2026-12-01", text: "A" }, { day: "2026-12-12", text: "B" }]);
  for (const settings of [{}, { prefs: {} }, doc(null), doc([{ text: "A" }]), doc("text")]) assert.deepEqual(storedDayNotes(settings), []);
});

test("a full list takes a new text for a day it has, and a new day only once another is gone", () => {
  const days = Array.from({ length: MAX_DAY_NOTES }, (_, index) => new Date(Date.UTC(2026, 0, 1 + index)).toISOString().slice(0, 10));
  const full = Object.fromEntries(days.map((day) => [day, { text: "x", at: 1 }]));
  assert.equal(dayNoteWrite(doc(full), days[7], "y", 2)[1].text, "y");
  assert.throws(() => dayNoteWrite(doc(full), "2027-12-12", "y", 2), { name: "CloudError", status: 409 });
  delete full[days[0]];
  assert.ok(dayNoteWrite(doc(full), "2027-12-12", "y", 2));
});

test("the journal sees a saved note and a removed one, and the other preferences do not read the key", () => {
  const settings = doc({ "2026-12-12": { at: 5, text: "A" } }, { theme: "dark" });
  const [path, value] = dayNoteWrite({}, "2026-12-12", "A", 5);
  const saved = { id: "1", writes: [[[...path], value]] };
  const removed = { id: "2", writes: [[[...dayNotePath("2026-12-12")], DELETED]] };
  assert.equal(settingsMatch(settings, saved), true);
  assert.equal(settingsMatch(settings, removed), false);
  assert.equal(settingsMatch(doc({}), saved, [removed]), true);
  assert.deepEqual(preferences(settings), preferences({ prefs: { theme: "dark" } }));
});
