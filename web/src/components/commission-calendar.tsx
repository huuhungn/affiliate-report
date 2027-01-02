"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent } from "react";
import { calendarStart, commissionCalendar, moveDay, weeksThatFit, type CalendarDay, type CalendarRow } from "@/lib/calendar";
import { formatDay, formatMoney, integer, monthsBack, vietnamToday } from "@/lib/format";
import { formatCount } from "@/lib/trend";
import styles from "./commission-calendar.module.css";

const CELL = 14;
const GAP = 4; // the column gap in commission-calendar.module.css
const LABEL = 22;
const WEEKDAYS = ["T2", "", "T4", "", "T6", "", "CN"];

export function CommissionCalendar({ rows, recordDay, dayHref }: { rows: readonly CalendarRow[]; recordDay?: string; dayHref: (date: string) => string }) {
  const today = vietnamToday();
  // The card's rows cover twelve months; at least six are drawn, so the grid keeps its shape.
  const start = calendarStart(rows, `${monthsBack(11)}-01`, `${monthsBack(5)}-01`);
  const { weeks, totals } = useMemo(() => commissionCalendar(rows, start, today), [rows, start, today]);
  const [fit, setFit] = useState(weeks.length);
  const [shown, setShown] = useState<string | null>(null);
  const [focusDate, setFocusDate] = useState<string | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const touchedOn = useRef<{ shown: string | null } | null>(null);
  const summaryId = useId();

  useEffect(() => {
    const element = scroller.current;
    if (!element) return;
    // A collapsed widget measures 0; the observer reports again when it opens.
    const observer = new ResizeObserver(([entry]) => {
      const width = entry.contentRect.width;
      if (width) setFit(weeksThatFit(width - LABEL - GAP, weeks.length, CELL, GAP));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, [weeks.length]);

  const visible = weeks.slice(-Math.min(fit, weeks.length));
  const days = visible.flat().filter((day): day is CalendarDay => day !== null);
  const first = days[0].date;
  const last = days[days.length - 1].date;
  const tabbable = focusDate && focusDate >= first && focusDate <= last ? focusDate : last;
  const active = days.find((day) => day.date === shown);

  const describe = (day: CalendarDay) => {
    const marks = `${day.date === today ? ", hôm nay" : ""}${day.date === recordDay ? ", ngày kỷ lục hoa hồng" : ""}`;
    const value = day.level === null
      ? day.date === today ? "chưa có dữ liệu" : "chưa nhập dữ liệu"
      : `${formatMoney(day.commission)} hoa hồng, ${formatCount(day.orders)}${day.partial ? ", dữ liệu một phần" : ""}`;
    return `${formatDay(day.date)}${marks}: ${value}`;
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const next = moveDay(tabbable, event.key, first, last);
    if (!next) return;
    event.preventDefault();
    scroller.current?.querySelector<HTMLElement>(`[data-day="${next}"]`)?.focus();
  };

  // A finger has no hover: the first tap on a day only shows its numbers, the second one opens its orders.
  const onClick = (date: string) => (event: MouseEvent) => {
    const touch = touchedOn.current;
    touchedOn.current = null; // a keyboard or a screen reader clicks without a pointer
    if (touch && touch.shown !== date) event.preventDefault();
  };

  const cell = (day: CalendarDay) => {
    const props = {
      "data-day": day.date,
      "data-level": day.level ?? "none",
      "data-today": day.date === today || undefined,
      "data-record": day.date === recordDay || undefined,
      className: styles.day,
      tabIndex: day.date === tabbable ? 0 : -1,
      "aria-label": describe(day),
      onFocus: () => { setFocusDate(day.date); setShown(day.date); },
      onPointerEnter: () => setShown(day.date),
    };
    // A day that was never imported has no orders to open.
    return day.level === null
      ? <span {...props} role="img" />
      : <Link {...props} href={dayHref(day.date)} prefetch={false} onClick={onClick(day.date)} />;
  };

  const columns = { gridTemplateColumns: `${LABEL}px repeat(${visible.length}, minmax(0, 20px))` };

  return (
    <section className={styles.calendar} aria-labelledby={`${summaryId}-title`} data-testid="commission-calendar">
      <h3 id={`${summaryId}-title`}>Lịch hoa hồng</h3>
      <p id={summaryId} className={styles.totals}>
        {`Từ ${formatDay(start)}: ${formatMoney(totals.commission)} hoa hồng · ${formatCount(totals.orders)} · ${integer.format(totals.orderDays)} ngày có đơn · ${integer.format(totals.notImported)} ngày chưa nhập`}
        {visible.length < weeks.length ? ` · lịch hiện ${integer.format(visible.length)} tuần gần nhất` : ""}
      </p>
      <div ref={scroller} className={styles.scroller}>
        <div className={styles.months} style={columns} aria-hidden="true">
          <span />
          {visible.map((week, index) => {
            // The month is named above the week that holds its first day; it may spill over the columns after it.
            const opens = week.find((day) => day?.date.endsWith("-01"));
            return <span key={index}>{opens && index < visible.length - 1 ? `T${Number(opens.date.slice(5, 7))}` : ""}</span>;
          })}
        </div>
        <div
          role="grid"
          aria-label="Hoa hồng theo ngày; dùng phím mũi tên để chọn ngày, Enter để xem đơn"
          aria-describedby={summaryId}
          className={styles.grid}
          onKeyDown={onKeyDown}
          onPointerDown={(event) => { touchedOn.current = event.pointerType === "touch" ? { shown } : null; }}
          onPointerCancel={() => { touchedOn.current = null; /* the touch became a scroll: no click follows */ }}
        >
          {WEEKDAYS.map((label, weekday) => (
            <div key={weekday} role="row" className={styles.row} style={columns}>
              <span className={styles.weekday} aria-hidden="true">{label}</span>
              {visible.map((week, index) => {
                const day = week[weekday];
                return <div key={day?.date ?? index} role="gridcell">{day ? cell(day) : null}</div>;
              })}
            </div>
          ))}
        </div>
      </div>
      {/* Sighted readout only: every day already carries the same words as its name. */}
      <p className={styles.readout} aria-hidden="true" data-testid="calendar-readout">
        {active ? describe(active) : "Trỏ hoặc chạm vào một ngày để xem chi tiết; bấm để mở đơn của ngày đó."}
      </p>
      <ul className={styles.legend} aria-label="Chú giải lịch">
        <li>
          <span>Ít</span>
          {[0, 1, 2, 3, 4, 5].map((level) => <i key={level} className={styles.key} data-level={level} aria-hidden="true" />)}
          <span>Nhiều</span>
        </li>
        <li><i className={styles.key} data-level="none" aria-hidden="true" />Chưa nhập</li>
        <li><i className={styles.key} data-level="0" data-today="true" aria-hidden="true" />Hôm nay</li>
        {recordDay ? <li><i className={styles.key} data-level="5" data-record="true" aria-hidden="true" />Kỷ lục</li> : null}
      </ul>
    </section>
  );
}
