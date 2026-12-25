// A calendar file of the sample deadlines, for reminders where the app cannot ring by itself. Runs under `node --test`.
import { byPriority, stillPostable, viaLive, type SampleTask } from "./samples.ts";

const escapeText = (value: string) => value.normalize("NFC")
  .replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n")
  .replace(/[\x00-\x08\x0b-\x1f\x7f]/g, "");

/** RFC 5545 line folding: 75 octets a line, a continuation starts with a space, and no character is cut in two. */
function fold(line: string) {
  const encoder = new TextEncoder();
  let out = "";
  let size = 0;
  for (const char of line) {
    const bytes = encoder.encode(char).length;
    if (size + bytes > 75) {
      out += "\r\n ";
      size = 1;
    }
    out += char;
    size += bytes;
  }
  return out;
}

const icsTime = (date: Date) => date.toISOString().replace(/[-:]|\.\d{3}/g, "");

/**
 * One event per open sample that can still be posted, at its deadline, with alarms a day and 3 hours before. `uidOf`
 * must give the same value for a sample every time, so importing again updates the events instead of adding more.
 */
export function sampleCalendar(tasks: readonly SampleTask[], now: Date, uidOf: (task: SampleTask) => string) {
  const events = tasks.filter((task) => stillPostable(task, now)).sort(byPriority).flatMap((task) => {
    const summary = escapeText(`${viaLive(task) ? "Hạn LIVE trả mẫu" : "Hạn trả mẫu"}: ${task.product_name}`);
    const alarm = (before: string) => ["BEGIN:VALARM", "ACTION:DISPLAY", `DESCRIPTION:${summary}`, `TRIGGER:${before}`, "END:VALARM"];
    return [
      "BEGIN:VEVENT",
      `UID:${uidOf(task)}@affiliate-report`,
      `DTSTAMP:${icsTime(now)}`,
      `DTSTART:${icsTime(new Date(task.deadline_at))}`,
      `SUMMARY:${summary}`,
      `DESCRIPTION:${escapeText([`Tài khoản: ${task.account}`, task.note].filter(Boolean).join("\n"))}`,
      ...alarm("-P1D"),
      ...alarm("-PT3H"),
      "END:VEVENT",
    ];
  });
  return ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Affiliate Report//Sample deadlines//VI", "CALSCALE:GREGORIAN", "METHOD:PUBLISH", ...events, "END:VCALENDAR"]
    .map((line) => `${fold(line)}\r\n`).join("");
}
