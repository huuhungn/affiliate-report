import assert from "node:assert/strict";
import { test } from "node:test";
import { sampleCalendar } from "./sample-calendar.ts";
import { LIVE_URL } from "./samples.ts";

const sample = (id, deadline_at, extra = {}) => ({ id, account: "A", product_name: `Mẫu ${id}`, deadline_at, status: "todo", extended: false, video_url: null, note: null, posted_at: null, ...extra });
const NOW = new Date("2026-12-10T01:00:00Z");
const calendar = (tasks) => sampleCalendar(tasks, NOW, (task) => `uuid-${task.id}`);

test("calendar: UTC times, stable UID, two alarms, only samples that can still be posted", () => {
  const text = calendar([
    sample(1, "2026-12-12T10:00:00+07:00"),
    sample(2, "2026-12-12T02:00:00Z", { status: "posted" }),
    sample(3, "2026-10-01T02:00:00Z"),
  ]);
  assert.equal(text.match(/BEGIN:VEVENT/g).length, 1);
  assert.match(text, /\r\nUID:uuid-1@affiliate-report\r\nDTSTAMP:20261210T010000Z\r\nDTSTART:20261212T030000Z\r\n/);
  assert.match(text, /TRIGGER:-P1D\r\n/);
  assert.match(text, /TRIGGER:-PT3H\r\n/);
  assert.match(text, /SUMMARY:Hạn trả mẫu: /);
  assert.match(calendar([sample(1, "2026-12-12T10:00:00+07:00", { video_url: LIVE_URL })]), /SUMMARY:Hạn LIVE trả mẫu: /);
  assert.ok(text.startsWith("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n"));
  assert.ok(text.endsWith("END:VCALENDAR\r\n"));
  assert.doesNotMatch(text.replaceAll("\r\n", ""), /[\r\n]/);
});

test("calendar: escapes text and folds at 75 octets without cutting a Vietnamese character", () => {
  const name = "Kem dưỡng ẩm phục hồi da, loại đặc biệt; dùng \\ buổi tối ".repeat(3);
  const text = calendar([sample(1, "2026-12-12T02:00:00Z", { product_name: name, note: "dòng một\r\ndòng hai" })]);
  const encoder = new TextEncoder();
  for (const line of text.split("\r\n")) {
    assert.ok(encoder.encode(line).length <= 75, line);
    assert.ok(!line.includes("\uFFFD"));
  }
  const unfolded = text.replaceAll("\r\n ", "");
  assert.ok(unfolded.includes(`SUMMARY:Hạn trả mẫu: ${name.replaceAll("\\", "\\\\").replaceAll(",", "\\,").replaceAll(";", "\\;")}\r\n`));
  assert.ok(unfolded.includes("DESCRIPTION:Tài khoản: A\\ndòng một\\ndòng hai\r\n"));
});
