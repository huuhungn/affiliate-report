import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import {
  WEEKDAYS,
  countdownText,
  dayKey,
  deadlineFromInputs,
  deadlineUrgency,
  longDate,
  monthGrid,
  parseDayKey,
  timeOfDay,
} from "@/lib/samples";
import { integer } from "@/lib/format";
import styles from "./samples.module.css";

const WEEK_HEADINGS = ["T2", "T3", "T4", "T5", "T6", "T7", "CN"];
const two = (value: number) => String(value).padStart(2, "0");
const HOURS = Array.from({ length: 24 }, (_, index) => two(index));
const MINUTES = Array.from({ length: 60 }, (_, index) => two(index));
const KEY_STEPS: Record<string, number> = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };

function shift(date: Date, days: number, months = 0) {
  const target = new Date(date.getFullYear(), date.getMonth() + months, 1);
  const lastDay = new Date(target.getFullYear(), target.getMonth() + 1, 0).getDate();
  return new Date(target.getFullYear(), target.getMonth(), Math.min(date.getDate(), lastDay) + days);
}

/**
 * Date and time in one block: a month calendar (keyboard: arrows, Home/End, Page Up/Down) and a time field.
 * "deadline" tints days by how urgent a deadline there would be and shows how many open samples each day already
 * has, so new deadlines can be spread out; "posted" only allows days up to `max`.
 */
export function DateTimePicker({ legend, mode, date, time, onDate, onTime, now, busyDays, max, error }: {
  legend: string;
  mode: "deadline" | "posted";
  date: string;
  time: string;
  onDate: (value: string) => void;
  onTime: (value: string) => void;
  now: Date;
  busyDays?: Map<string, number>;
  max?: Date;
  error?: string;
}) {
  const ids = useId();
  const selected = parseDayKey(date);
  const today = dayKey(now);
  const [focus, setFocus] = useState(() => selected ?? new Date(now.getFullYear(), now.getMonth(), now.getDate()));
  const moved = useRef(false);
  const grid = useRef<HTMLTableElement>(null);
  const focusKey = dayKey(focus);
  const maxKey = max ? dayKey(max) : null;

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    grid.current?.querySelector<HTMLButtonElement>(`[data-day="${focusKey}"]`)?.focus();
  }, [focusKey]);

  const [hour = "23", minute = "59"] = /^\d{2}:\d{2}$/.test(time) ? time.split(":") : [];
  const weeks = monthGrid(focus.getFullYear(), focus.getMonth());
  const at = deadlineFromInputs(date, time);
  const preview = at ? new Date(at) : null;

  function move(next: Date, fromKeyboard: boolean) {
    moved.current = fromKeyboard;
    // Never park the roving focus on a disabled day: Tab could no longer reach the calendar.
    setFocus(max && next > max ? new Date(max.getFullYear(), max.getMonth(), max.getDate()) : next);
  }

  function onKeyDown(event: KeyboardEvent<HTMLTableElement>) {
    let next: Date | null = null;
    if (event.key in KEY_STEPS) next = shift(focus, KEY_STEPS[event.key]);
    else if (event.key === "Home") next = shift(focus, -((focus.getDay() + 6) % 7));
    else if (event.key === "End") next = shift(focus, 6 - ((focus.getDay() + 6) % 7));
    else if (event.key === "PageUp") next = shift(focus, 0, -1);
    else if (event.key === "PageDown") next = shift(focus, 0, 1);
    if (!next) return;
    event.preventDefault();
    move(next, true);
  }

  const monthLabel = `Tháng ${focus.getMonth() + 1}/${focus.getFullYear()}`;
  const summaryUrgency = preview && mode === "deadline" ? deadlineUrgency(preview, now) : undefined;

  return (
    <fieldset className={styles.picker} aria-describedby={error ? `${ids}-error` : undefined} data-invalid={error ? (mode === "posted" ? "time" : "date") : undefined}>
      <legend className={styles.pickerLegend}>{legend}</legend>
      <p className={styles.pickerSummary} data-urgency={summaryUrgency}>
        {preview ? (
          <>
            {/* Only the chosen time is announced; the countdown changes every minute. */}
            <strong aria-live="polite">{timeOfDay(preview)} · {longDate(preview)}</strong>
            {mode === "deadline" ? <span className={styles.flag} data-urgency={summaryUrgency}>{countdownText(preview, now)}</span> : null}
          </>
        ) : mode === "deadline" && error ? (
          // In place of the prompt: below the time, a phone could not show it together with the first weeks.
          <span id={`${ids}-error`} className={styles.fieldError} role="alert">{error}</span>
        ) : <span>{selected ? "Nhập giờ hợp lệ" : "Chọn một ngày trên lịch"}</span>}
      </p>

      <div className={styles.pickerBody}>
        <div className={styles.calendar}>
          <div className={styles.calendarHeader}>
            <button type="button" className={styles.calendarNav} aria-label="Tháng trước" onClick={() => move(shift(focus, 0, -1), false)}><ChevronLeft size={18} aria-hidden="true" /></button>
            <span id={`${ids}-month`} className={styles.calendarMonth} aria-live="polite">{monthLabel}</span>
            <button type="button" className={styles.calendarNav} aria-label="Tháng sau" disabled={maxKey !== null && focus.getFullYear() * 12 + focus.getMonth() >= max!.getFullYear() * 12 + max!.getMonth()} onClick={() => move(shift(focus, 0, 1), false)}><ChevronRight size={18} aria-hidden="true" /></button>
          </div>
          <table ref={grid} className={styles.calendarGrid} aria-labelledby={`${ids}-month`} onKeyDown={onKeyDown}>
            <thead>
              <tr>{WEEK_HEADINGS.map((label, index) => <th key={label} scope="col" abbr={WEEKDAYS[(index + 1) % 7]}>{label}</th>)}</tr>
            </thead>
            <tbody>
              {Array.from({ length: 6 }, (_, week) => (
                <tr key={week}>
                  {weeks.slice(week * 7, week * 7 + 7).map((day) => {
                    const key = dayKey(day);
                    const outside = day.getMonth() !== focus.getMonth();
                    const disabled = maxKey !== null && key > maxKey;
                    const busy = busyDays?.get(key) ?? 0;
                    // A deadline at the end of that day: tints the days that would start red or amber.
                    const tint = mode === "deadline" && key >= today ? deadlineUrgency(new Date(day.getFullYear(), day.getMonth(), day.getDate(), 23, 59), now) : undefined;
                    const label = `${day.getDate()} tháng ${day.getMonth() + 1} năm ${day.getFullYear()}, ${WEEKDAYS[day.getDay()]}${key === today ? ", hôm nay" : ""}${busy ? `, đã có ${busy} hàng mẫu đến hạn` : ""}`;
                    return (
                      <td key={key}>
                        <button
                          type="button"
                          data-day={key}
                          data-outside={outside || undefined}
                          data-tint={tint === "later" ? undefined : tint}
                          aria-label={label}
                          aria-pressed={key === date}
                          aria-current={key === today ? "date" : undefined}
                          disabled={disabled}
                          tabIndex={key === focusKey ? 0 : -1}
                          onClick={() => { onDate(key); move(day, false); }}
                        >
                          <span>{day.getDate()}</span>
                          {busy ? <span className={styles.busy} data-count={integer.format(busy)} aria-hidden="true" /> : null}
                        </button>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div className={styles.pickerSide}>
          {/* Two selects instead of <input type="time">, which shows AM/PM on English-language browsers. */}
          <fieldset className={styles.timeField}>
            <legend>Giờ</legend>
            <span className={styles.timeSelects}>
              <select aria-label="Giờ" aria-invalid={mode === "posted" && error ? true : undefined} aria-describedby={mode === "posted" && error ? `${ids}-error` : undefined} value={hour} onChange={(event) => onTime(`${event.target.value}:${minute}`)}>
                {HOURS.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
              <span aria-hidden="true">:</span>
              <select aria-label="Phút" value={minute} onChange={(event) => onTime(`${hour}:${event.target.value}`)}>
                {MINUTES.map((value) => <option key={value} value={value}>{value}</option>)}
              </select>
            </span>
          </fieldset>
          {mode === "deadline" ? (
            <ul className={styles.pickerLegendList} aria-label="Chú thích lịch">
              <li data-tint="urgent">Đỏ: còn ≤ 3 ngày</li>
              <li data-tint="soon">Vàng: còn 4–5 ngày</li>
              <li><span className={styles.busy} aria-hidden="true">2</span>Số hàng mẫu đã hẹn ngày đó</li>
            </ul>
          ) : null}
          <button type="button" className={styles.todayButton} onClick={() => {
            const base = new Date(now.getFullYear(), now.getMonth(), now.getDate());
            if (mode === "posted") {
              onDate(dayKey(base));
              onTime(timeOfDay(now));
            }
            move(base, false);
          }}>{mode === "posted" ? "Đặt về bây giờ" : "Về tháng này"}</button>
        </div>
      </div>
      {mode === "posted" && error ? <p id={`${ids}-error`} className={styles.fieldError} role="alert">{error}</p> : null}
    </fieldset>
  );
}
