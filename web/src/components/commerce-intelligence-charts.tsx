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
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  useActiveTooltipLabel,
  useIsTooltipActive,
} from "recharts";
import type { AnalyticsBreakdownRow, AnalyticsSummary, AnalyticsTrendRow } from "@/lib/api";
import { formatDay, formatMoney, formatShortDay, integer, statusLabel } from "@/lib/format";
import type { AccountDirectory } from "@/lib/account-directory";
import { TREND_SERIES, TREND_WINDOW, formatCount, hasDailyTarget, isIsolated, visibleTrend, type TrendSeriesKey } from "@/lib/trend";
import styles from "./commerce-intelligence-charts.module.css";

// Intl.NumberFormat({notation: "compact"}) tự rút "tỷ" xuống còn đúng một chữ "T" — cách chữ
// "Tr" (triệu) đúng một ký tự, cỡ chữ trục chỉ 11-12px nên rất dễ đọc nhầm 1,2 triệu thành 1,2
// tỷ (sai 1000 lần) trên đúng dữ liệu tiền hoa hồng thật. Viết tay để giữ "Tỷ" đủ chữ, phân biệt
// rõ với "Tr".
function compactMoneyTick(value: number): string {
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

// Not-imported days are null, so each series breaks there instead of dropping to 0. A day with
// no value on either side would draw nothing, so it gets a dot (data-period names its day).
function isolatedDot(data: AnalyticsTrendRow[], key: "daily_target", color: string) {
  const values = data.map((row) => row[key]);
  return function renderDot({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) {
    if (cx == null || cy == null || index == null || !isIsolated(values, index)) return null;
    return <circle cx={cx} cy={cy} r={4} fill={color} data-period={data[index].period} />;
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

function isolatedRows(data: AnalyticsTrendRow[], key: TrendSeriesKey) {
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

// In tooltip order: the target sits next to the commission it is compared with.
const SERIES_NAMES: Record<string, string> = { actual_commission: "Hoa hồng", daily_target: "Mục tiêu ngày", final_received: "Đã nhận", actual_gmv: "GMV thực tế", orders: "Số đơn" };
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

const TREND_TILES = "Số liệu trên biểu đồ xu hướng";

// KPI tiles act as tabs over one chart: each shows its series' total for the range (the API summary)
// and selects the series the chart draws. Only actual commission keeps the received line, the daily
// target and its missed days. The page holds the selected series, because a scope it has not loaded
// yet remounts the chart: a filter change keeps it. Not persisted: every visit starts on actual commission.
export function CommissionTrendChart({ rows, totals, periodHref, seriesKey, onSeriesChange }: { rows: AnalyticsTrendRow[]; totals: Pick<AnalyticsSummary, TrendSeriesKey>; periodHref?: (period: string) => string; seriesKey: TrendSeriesKey; onSeriesChange: (key: TrendSeriesKey) => void }) {
  const series = TREND_SERIES.find((item) => item.key === seriesKey) ?? TREND_SERIES[0];
  const commission = series.key === "actual_commission";
  const count = series.unit === "count";
  const color = series.key === "final_received" ? "var(--chart-lime)" : "var(--chart-cyan)";
  const data = visibleTrend(rows);
  const showTarget = commission && hasDailyTarget(data);
  const missed = commission ? data.filter((row) => row.target_met === false) : [];
  const titleId = useId();
  const descriptionId = useId();
  const router = useRouter();
  const panel = useRef<HTMLDivElement>(null);
  const activeLabel = useRef<string | undefined>(undefined);
  const openPeriod = (label: unknown) => {
    const row = data.find((item) => item.period === String(label));
    // A not-imported day has no orders to open.
    if (periodHref && row && row.coverage !== "not_imported") router.push(periodHref(row.period));
  };
  const selectSeries = (value: string) => {
    onSeriesChange(value as TrendSeriesKey);
    // A short fade marks the switch: opacity only, and none with reduced motion (DESIGN.md).
    if (!window.matchMedia("(prefers-reduced-motion: reduce)").matches) panel.current?.animate([{ opacity: 0.4 }, { opacity: 1 }], { duration: 180, easing: "ease-out" });
  };
  const chart = (
    // recharts' accessibilityLayer moves the tooltip with the arrow keys; Enter opens the day it shows.
    <figure className={styles.chart} role="group" aria-labelledby={titleId} aria-describedby={descriptionId} onKeyDown={periodHref ? (event) => { if (event.key === "Enter") openPeriod(activeLabel.current); } : undefined}>
      <figcaption id={titleId} className="sr-only">{series.title}</figcaption>
      <p id={descriptionId} className="sr-only">{`Biểu đồ vùng hiển thị tối đa ${TREND_WINDOW} kỳ gần nhất; ngày chưa nhập để trống, không tính là 0.${showTarget ? " Đường nét đứt là mục tiêu ngày; ngày chưa đạt có dấu tam giác chỉ xuống." : ""}${periodHref ? " Dùng phím mũi tên để chọn ngày, Enter để xem đơn." : ""} Bảng dữ liệu tương đương nằm ngay sau biểu đồ.`}</p>
      <div className={styles.legend} role="group" aria-label="Chú giải biểu đồ">
        {commission ? <><span data-series="commission">Hoa hồng thực tế</span><span data-series="received">Tiền đã nhận</span></> : <span data-series={series.key === "final_received" ? "received" : series.key}>{series.label}</span>}
        {showTarget ? <span data-series="target">Mục tiêu ngày</span> : null}
        {missed.length ? <span data-series="missed">Chưa đạt</span> : null}
      </div>
      <ResponsiveContainer width="100%" height={286}>
        <AreaChart
          data={data}
          margin={{ top: 12, right: 8, left: 0, bottom: 4 }}
          accessibilityLayer
          style={periodHref ? { cursor: "pointer" } : undefined}
          onClick={periodHref ? (state) => openPeriod(state?.activeLabel) : undefined}
        >
          {periodHref ? <ActiveLabelSync onChange={(label) => { activeLabel.current = label; }} /> : null}
          <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
          <XAxis dataKey="period" tickFormatter={(value) => formatShortDay(String(value))} tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          {/* Orders are a count: whole numbers, never a money scale. */}
          <YAxis tickFormatter={(value) => (count ? integer.format(Number(value)) : compactMoneyTick(Number(value)))} allowDecimals={!count} tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          {/* filterNull off: a not-imported day must still open its tooltip to say so. */}
          {/* Wraps: a partial day's label names its missing accounts and must fit a 320px screen. */}
          <Tooltip contentStyle={{ ...tooltipStyle, whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 220 }} filterNull={false} itemSorter={(item) => SERIES_ORDER.indexOf(String(item.dataKey))} formatter={(value, _name, item) => [value == null ? "—" : count ? formatCount(Number(value)) : formatMoney(Number(value)), SERIES_NAMES[String(item.dataKey)]]} labelFormatter={(label, payload) => tooltipLabel(String(label), payload?.[0]?.payload, Boolean(periodHref), commission)} labelStyle={{ color: "var(--text-primary)" }} itemStyle={{ color: "var(--text-primary)" }} />
          <Area key={series.key} type="monotone" dataKey={series.key} name={series.label} stroke={color} fill={series.key === "final_received" ? "var(--chart-lime)" : "var(--chart-cyan-soft)"} fillOpacity={series.key === "final_received" ? 0.16 : undefined} strokeWidth={2.5} activeDot={{ r: 4 }} isAnimationActive={false} />
          {commission ? <Area type="monotone" dataKey="final_received" name="Đã nhận" stroke="var(--chart-lime)" fill="transparent" strokeWidth={2} isAnimationActive={false} /> : null}
          {missed.map((row) => <ReferenceDot key={row.period} x={row.period} y={Number(row.actual_commission)} shape={missedMark(row.period)} />)}
          {/* On a missed day the triangle is the commission point, so no dot peeks out from under it. */}
          {isolatedRows(data, series.key).filter((row) => !missed.includes(row)).map((row) => <ReferenceDot key={`${series.key}:${row.period}`} x={row.period} y={Number(row[series.key])} shape={isolatedMark(row.period, color, 5)} />)}
          {commission ? isolatedRows(data, "final_received").map((row) => <ReferenceDot key={`final_received:${row.period}`} x={row.period} y={Number(row.final_received)} shape={isolatedMark(row.period, "var(--chart-lime)", 2.5, true)} />) : null}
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
      {/* Not a tab stop of its own: the chart inside is the next one. */}
      <Tabs.Content ref={panel} value={series.key} tabIndex={-1}>{chart}</Tabs.Content>
    </Tabs.Root>
  );
}

export function AccountContributionChart({ rows, directory }: { rows: AnalyticsBreakdownRow[]; directory: AccountDirectory }) {
  const titleId = useId();
  const descriptionId = useId();
  const data = rows
    .filter((row) => row.account)
    .slice(0, 8)
    .map((row) => ({ ...row, label: directory.label(row.account) }));
  return (
    <figure className={styles.chart} role="group" aria-labelledby={titleId} aria-describedby={descriptionId}>
      <figcaption id={titleId} className="sr-only">Đóng góp hoa hồng theo tài khoản</figcaption>
      <p id={descriptionId} className="sr-only">Biểu đồ thanh ngang so sánh tối đa tám tài khoản có đóng góp cao nhất.</p>
      <ResponsiveContainer width="100%" height={Math.max(220, data.length * 46)}>
        <BarChart data={data} layout="vertical" margin={{ top: 4, right: 16, left: 8, bottom: 4 }} accessibilityLayer>
          <CartesianGrid stroke="var(--chart-grid)" horizontal={false} />
          <XAxis type="number" tickFormatter={(value) => compactMoneyTick(Number(value))} tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          <YAxis dataKey="label" type="category" width={96} tickLine={false} axisLine={false} tick={{ fill: "var(--text-secondary)", fontSize: 12 }} />
          <Tooltip contentStyle={tooltipStyle} formatter={(value) => [formatMoney(Number(value)), "Hoa hồng thực tế"]} />
          <Bar dataKey="actual_commission" fill="var(--chart-cyan)" radius={[0, 7, 7, 0]} isAnimationActive={false} />
        </BarChart>
      </ResponsiveContainer>
    </figure>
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
