"use client";

import { useEffect, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import { Tabs } from "radix-ui";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ReferenceDot,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  useActiveTooltipLabel,
  useIsTooltipActive,
} from "recharts";
import { loadDayNotes, type AnalyticsBreakdownRow, type AnalyticsResponse, type AnalyticsSummary, type AnalyticsTrendRow, type DayNote } from "@/lib/api";
import { formatDay, formatMoney, formatShortDay, integer, statusLabel } from "@/lib/format";
import { TREND_SERIES, TREND_WINDOW, formatCount, hasDailyTarget, hasPreviousDay, isIsolated, visibleTrend, type TrendSeriesKey } from "@/lib/trend";
import { amountsHidden, HIDDEN_AMOUNT } from "@/lib/hide-amounts";
import { useApi } from "@/lib/use-api";
import { DayNotes } from "./day-notes";
import styles from "./commerce-intelligence-charts.module.css";

// Intl.NumberFormat({notation: "compact"}) tự rút "tỷ" xuống còn đúng một chữ "T" — cách chữ
// "Tr" (triệu) đúng một ký tự, cỡ chữ trục chỉ 11-12px nên rất dễ đọc nhầm 1,2 triệu thành 1,2
// tỷ (sai 1000 lần) trên đúng dữ liệu tiền hoa hồng thật. Viết tay để giữ "Tỷ" đủ chữ, phân biệt
// rõ với "Tr".
function compactMoneyTick(value: number): string {
  if (amountsHidden()) return HIDDEN_AMOUNT;
  const abs = Math.abs(value);
  const scaled = (divisor: number) => (value / divisor).toLocaleString("vi-VN", { maximumFractionDigits: 1 });
  if (abs >= 1_000_000_000) return `${scaled(1_000_000_000)} Tỷ`;
  if (abs >= 1_000_000) return `${scaled(1_000_000)} Tr`;
  if (abs >= 1_000) return `${scaled(1_000)} N`;
  return String(Math.round(value));
}

const tooltipStyle = {
  background: "var(--surface-raised)",
  border: "1px solid var(--border-strong)",
  borderRadius: 12,
  color: "var(--text-primary)",
  boxShadow: "var(--shadow-popover)",
};

/** `previous_value`: the drawn series on the matching day of the previous period. */
type ChartRow = AnalyticsTrendRow & { previous_value: number | null };

// Not-imported days are null, so each series breaks there instead of dropping to 0. A day with
// no value on either side would draw nothing, so it gets a dot (data-period names its day).
function isolatedDot(data: ChartRow[], key: "daily_target" | "previous_value", color: string, hollow = false) {
  const values = data.map((row) => row[key]);
  return function renderDot({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) {
    if (cx == null || cy == null || index == null || !isIsolated(values, index)) return null;
    return <circle cx={cx} cy={cy} r={4} fill={hollow ? "var(--surface-primary)" : color} stroke={hollow ? color : undefined} strokeWidth={2} data-period={data[index].period} />;
  };
}

// A day the API judged missed (target_met false) gets a down triangle on its commission point, so
// the shape says it and not only the color; the tooltip and the tables say it in words. A reference
// dot is drawn above every area, so the received line cannot cover it.
function missedMark(period: string) {
  return function renderMark({ cx, cy }: { cx?: number; cy?: number }) {
    if (cx == null || cy == null) return <g />;
    return <path d={`M${cx - 7},${cy - 6}h14l-7,12z`} fill="var(--chart-coral)" stroke="var(--surface-primary)" strokeWidth={1.5} data-period={period} data-missed="" />;
  };
}

// A small note bubble above the plot, where no line, dot or missed triangle reaches.
function noteMark(period: string) {
  return function renderMark({ x1, y1, y2 }: { x1: number; y1: number; y2: number }) {
    return <path d={`M${x1 - 5},${Math.min(y1, y2) - 17}h10v7h-3l-2,4l-2,-4h-3z`} fill="var(--text-secondary)" data-note={period} />;
  };
}

function isolatedRows(data: ChartRow[], key: TrendSeriesKey) {
  const values = data.map((row) => row[key]);
  return data.filter((_, index) => isIsolated(values, index));
}

// A series' lone days are reference dots, so they sit above every line (the dashed target too). The
// received dot is smaller, ringed and drawn last: on a day where it equals commission both stay
// visible, as a lime centre in the commission dot or on the missed triangle.
function isolatedMark(period: string, color: string, radius: number, ringed = false) {
  return function renderMark({ cx, cy }: { cx?: number; cy?: number }) {
    if (cx == null || cy == null) return <g />;
    return <circle cx={cx} cy={cy} r={radius} fill={color} stroke={ringed ? "var(--surface-primary)" : undefined} strokeWidth={ringed ? 1 : undefined} data-period={period} />;
  };
}

// In tooltip order, after the selected series: the previous period and the target sit next to what they are compared with.
const SERIES_NAMES: Record<string, string> = { previous_value: "Kỳ trước", actual_commission: "Hoa hồng", daily_target: "Mục tiêu ngày", final_received: "Đã nhận", actual_gmv: "GMV thực tế", orders: "Số đơn" };
const SERIES_ORDER = Object.keys(SERIES_NAMES);

function tooltipLabel(label: string, row: AnalyticsTrendRow | undefined, clickable: boolean, target: boolean) {
  const day = formatDay(label);
  if (row?.coverage === "not_imported") return `${day} · Chưa nhập`;
  const missing = row?.coverage === "partial" ? ` · Thiếu dữ liệu: ${(row.missing_accounts ?? []).join(", ")}` : "";
  const missed = target && row?.target_met === false ? ` · Chưa đạt mục tiêu ngày (thiếu ${formatMoney(row.target_shortfall)})` : "";
  return `${day}${missing}${missed}${clickable ? " · Bấm để xem đơn" : ""}`;
}

// Reports the day the tooltip shows from inside the chart, where recharts' hooks can read it.
function ActiveLabelSync({ onChange }: { onChange: (label: string | undefined) => void }) {
  const label = useActiveTooltipLabel();
  const active = useIsTooltipActive();
  useEffect(() => onChange(active && label != null ? String(label) : undefined), [active, label, onChange]);
  return null;
}

// recharts' default minus mousemove: a tap sends mousemove and click together, and a delayed move leaves the click on the
// day tapped before.
const UNTHROTTLED_MOUSE: (keyof GlobalEventHandlersEventMap)[] = ["touchmove", "pointermove", "scroll", "wheel"];

const TREND_TILES = "Số liệu trên biểu đồ xu hướng";

// KPI tiles act as tabs over one chart: each shows its series' total for the range (the API summary)
// and selects the series the chart draws. Only actual commission keeps the received line, the daily
// target and its missed days. The page holds the selected series, because a scope it has not loaded
// yet remounts the chart: a filter change keeps it. Not persisted: every visit starts on actual commission.
export function CommissionTrendChart({ rows, totals, periodHref, seriesKey, onSeriesChange, previousRest, writable }: { rows: AnalyticsTrendRow[]; totals: Pick<AnalyticsSummary, TrendSeriesKey>; periodHref?: (period: string) => string; seriesKey: TrendSeriesKey; onSeriesChange: (key: TrendSeriesKey) => void; previousRest: AnalyticsResponse["previous_rest"]; /** The user may add, change and remove the notes of days. */ writable: boolean }) {
  const series = TREND_SERIES.find((item) => item.key === seriesKey) ?? TREND_SERIES[0];
  const commission = series.key === "actual_commission";
  const count = series.unit === "count";
  const color = series.key === "final_received" ? "var(--chart-lime)" : "var(--chart-cyan)";
  const data: ChartRow[] = visibleTrend(rows).map((row) => ({ ...row, previous_value: row.previous?.[series.key] ?? null }));
  const showTarget = commission && hasDailyTarget(data);
  const showPrevious = hasPreviousDay(data);
  const notes = useApi<DayNote[]>("day-notes", loadDayNotes, "Không thể tải ghi chú.");
  const noteOf = new Map((notes.data ?? []).map((note) => [note.day, note.text]));
  const noted = data.filter((row) => noteOf.has(row.period));
  const missed = commission ? data.filter((row) => row.target_met === false) : [];
  const titleId = useId();
  const descriptionId = useId();
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const activeLabel = useRef<string | undefined>(undefined);
  const touchedOn = useRef<{ shown: string | undefined } | null>(null);
  const openPeriod = (label: unknown) => {
    const row = data.find((item) => item.period === String(label));
    // A not-imported day has no orders to open.
    if (periodHref && row && row.coverage !== "not_imported") router.push(periodHref(row.period));
  };
  // A finger has no hover: the first tap on a day only shows its numbers, the second one opens its orders.
  const clickPeriod = (label: unknown) => {
    const touch = touchedOn.current;
    touchedOn.current = null; // a screen reader may click without a pointer
    if (!touch || touch.shown === String(label)) openPeriod(label);
  };
  const selectSeries = (value: string) => {
    onSeriesChange(value as TrendSeriesKey);
    // A short fade marks the switch: opacity only, and none with reduced motion (DESIGN.md).
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) panel.current?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  };
  const chart = (
    // recharts' accessibilityLayer moves the tooltip with the arrow keys; Enter opens the day it shows.
    <figure className={styles.chart} role="group" aria-labelledby={titleId} aria-describedby={descriptionId} onPointerDown={(event) => { touchedOn.current = event.pointerType === "touch" ? { shown: activeLabel.current } : null; }} onKeyDown={periodHref ? (event) => { if (event.key === "Enter") openPeriod(activeLabel.current); } : undefined}>
      <figcaption id={titleId} className="sr-only">{series.title}</figcaption>
      <p id={descriptionId} className="sr-only">{`Biểu đồ vùng hiển thị tối đa ${TREND_WINDOW} kỳ gần nhất; ngày chưa nhập để trống, không tính là 0.${showTarget ? " Đường nét đứt là mục tiêu ngày; ngày chưa đạt có dấu tam giác chỉ xuống." : ""}${showPrevious ? " Đường chấm là kỳ trước, ngày đầu kỳ trước nằm cùng chỗ với ngày đầu kỳ này." : ""}${noted.length ? " Ngày có ghi chú có dấu ở mép trên." : ""}${periodHref ? " Dùng phím mũi tên để chọn ngày, Enter để xem đơn." : ""} Bảng dữ liệu tương đương nằm sau biểu đồ.`}</p>
      <div className={styles.legend} role="group" aria-label="Chú giải biểu đồ">
        <span data-series={series.key === "final_received" ? "received" : series.key}>{series.label}</span>
        {showPrevious ? <span data-series="previous">Kỳ trước</span> : null}
        {commission ? <span data-series="received">Tiền đã nhận</span> : null}
        {showTarget ? <span data-series="target">Mục tiêu ngày</span> : null}
        {missed.length ? <span data-series="missed">Chưa đạt</span> : null}
        {noted.length ? <span data-series="note">Ghi chú</span> : null}
      </div>
      <ResponsiveContainer width="100%" height={286}>
        <AreaChart
          data={data}
          margin={{ top: noted.length ? 24 : 12, right: 8, left: 0, bottom: 4 }}
          accessibilityLayer
          throttledEvents={UNTHROTTLED_MOUSE}
          style={periodHref ? { cursor: "pointer" } : undefined}
          onClick={periodHref ? (state) => clickPeriod(state?.activeLabel) : undefined}
        >
          {periodHref ? <ActiveLabelSync onChange={(label) => { activeLabel.current = label; }} /> : null}
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="period" tickFormatter={(value) => formatShortDay(String(value))} tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          {/* Orders are a count: whole numbers, never a money scale. */}
          <YAxis tickFormatter={(value) => (count ? integer.format(Number(value)) : compactMoneyTick(Number(value)))} allowDecimals={!count} tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          {/* filterNull off: a not-imported day must still open its tooltip to say so. */}
          {/* Wraps: a partial day's label names its missing accounts and must fit a 320px screen. */}
          <Tooltip contentStyle={{ ...tooltipStyle, whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 220 }} filterNull={false} itemSorter={(item) => (item.dataKey === series.key ? -1 : SERIES_ORDER.indexOf(String(item.dataKey)))} formatter={(value, _name, item) => {
            const name = SERIES_NAMES[String(item.dataKey)];
            const matched = item.dataKey === "previous_value" ? (item.payload as ChartRow).previous : undefined;
            // Past the end of a shorter previous period there is no day to compare with, so no line about one.
            if (matched === null) return null;
            return [value == null ? "—" : count ? formatCount(Number(value)) : formatMoney(Number(value)), matched ? `${name} (${formatShortDay(matched.period)})` : name];
          }} labelFormatter={(label, payload) => {
            const text = tooltipLabel(String(label), payload?.[0]?.payload, Boolean(periodHref), commission);
            const note = noteOf.get(String(label));
            return note ? <>{text}<span className={styles.tooltipNote}>Ghi chú: {note}</span></> : text;
          }} labelStyle={{ color: "var(--text-primary)" }} itemStyle={{ color: "var(--text-primary)", paddingTop: 1, paddingBottom: 1 }} />
          <Area key={series.key} type="monotone" dataKey={series.key} name={series.label} stroke={color} fill={series.key === "final_received" ? "var(--chart-lime)" : "var(--chart-cyan-soft)"} fillOpacity={series.key === "final_received" ? 0.16 : undefined} strokeWidth={2.5} activeDot={{ r: 4 }} isAnimationActive={false} />
          {/* The color of its series, dotted: apart from the solid received line and the dashed target steps, and lost in its own series where both are equal. */}
          {showPrevious ? <Area type="monotone" dataKey="previous_value" name="Kỳ trước" stroke={color} fill="none" strokeWidth={2} strokeDasharray="0.1 5" strokeLinecap="round" dot={isolatedDot(data, "previous_value", color, true)} activeDot={false} isAnimationActive={false} /> : null}
          {commission ? <Area type="monotone" dataKey="final_received" name="Đã nhận" stroke="var(--chart-lime)" fill="transparent" strokeWidth={2} isAnimationActive={false} /> : null}
          {/* Marks are always of a drawn day. Without ifOverflow recharts drops one on the first day at some widths, where rounding puts it a hair left of the axis. */}
          {noted.map((row) => <ReferenceLine key={`note:${row.period}`} x={row.period} ifOverflow="visible" shape={noteMark(row.period)} />)}
          {missed.map((row) => <ReferenceDot key={row.period} x={row.period} y={Number(row.actual_commission)} ifOverflow="visible" shape={missedMark(row.period)} />)}
          {/* On a missed day the triangle is the commission point, so no dot peeks out from under it. */}
          {isolatedRows(data, series.key).filter((row) => !missed.includes(row)).map((row) => <ReferenceDot key={`${series.key}:${row.period}`} x={row.period} y={Number(row[series.key])} ifOverflow="visible" shape={isolatedMark(row.period, color, 5)} />)}
          {commission ? isolatedRows(data, "final_received").map((row) => <ReferenceDot key={`final_received:${row.period}`} x={row.period} y={Number(row.final_received)} ifOverflow="visible" shape={isolatedMark(row.period, "var(--chart-lime)", 2.5, true)} />) : null}
          {showTarget ? <Area type="step" dataKey="daily_target" name="Mục tiêu ngày" stroke="var(--text-muted)" fill="none" strokeWidth={1.5} strokeDasharray="6 4" dot={isolatedDot(data, "daily_target", "var(--text-muted)")} activeDot={false} isAnimationActive={false} /> : null}
        </AreaChart>
      </ResponsiveContainer>
    </figure>
  );
  return (
    <Tabs.Root className={styles.series} value={series.key} onValueChange={selectSeries}>
      <Tabs.List className={styles.tiles} aria-label={TREND_TILES}>
        {TREND_SERIES.map((item) => (
          <Tabs.Trigger key={item.key} value={item.key} className={styles.tile}>
            <span>{item.label}</span> <strong>{item.unit === "count" ? integer.format(totals[item.key]) : formatMoney(totals[item.key])}</strong>
          </Tabs.Trigger>
        ))}
      </Tabs.List>
      {/* The tiles total the whole range (the KPI cards' figures), so say when the chart draws less. */}
      {rows.length > data.length ? <p className={styles.windowNote}>{`Biểu đồ chỉ vẽ ${data.length} kỳ cuối, từ ${formatDay(data[0].period)}; số trên ô là tổng cả phạm vi.`}</p> : null}
      {showPrevious && previousRest ? <p className={styles.windowNote}>{`Kỳ trước còn ${formatShortDay(previousRest.start)}${previousRest.end === previousRest.start ? "" : `–${formatShortDay(previousRest.end)}`}, có trong tổng so sánh nhưng không vẽ.`}</p> : null}
      {/* Not a tab stop of its own: the chart inside is the next one. */}
      <Tabs.Content ref={panel} value={series.key} tabIndex={-1}>{chart}</Tabs.Content>
      <DayNotes notes={notes.data ?? []} loadError={notes.error} days={data.map((row) => row.period)} writable={writable} />
    </Tabs.Root>
  );
}

// Same tones as StatusBadge (ui.tsx): settled success, pending warning, ineligible danger, anything else neutral.
const STATUS_COLORS: Record<string, string> = {
  settled: "var(--chart-lime)",
  pending: "var(--chart-amber)",
  ineligible: "var(--chart-coral)",
};

function statusColor(status: string | null | undefined) {
  return STATUS_COLORS[status?.trim().toLowerCase() ?? ""] ?? "var(--chart-neutral)";
}

export function StatusMixChart({ rows }: { rows: AnalyticsBreakdownRow[] }) {
  const titleId = useId();
  const descriptionId = useId();
  const data = rows.filter((row) => row.status).slice(0, 8).map((row) => ({ ...row, label: statusLabel(row.status) }));
  return (
    <figure className={styles.chart} role="group" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <figcaption id={titleId} className="sr-only">Quy mô GMV theo trạng thái đơn hàng</figcaption>
      <p id={descriptionId} className="sr-only">Biểu đồ thanh ngang so sánh GMV của tối đa tám trạng thái đơn hàng.</p>
      <ResponsiveContainer width="100%" height={Math.max(220, data.length * 42)}>
        <BarChart data={data} layout="vertical" margin={{ top: 8, right: 12, left: 8, bottom: 4 }} accessibilityLayer>
          <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
          <XAxis type="number" tickFormatter={(value) => compactMoneyTick(Number(value))} tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 11 }} />
          <YAxis dataKey="label" type="category" width={116} tickLine={false} axisLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 11 }} />
          <Tooltip contentStyle={tooltipStyle} formatter={(value) => [formatMoney(Number(value)), "GMV"]} />
          <Bar dataKey="gross_gmv" radius={[0, 7, 7, 0]} isAnimationActive={false}>
            {data.map((row, index) => <Cell key={row.status ?? index} fill={statusColor(row.status)} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}
