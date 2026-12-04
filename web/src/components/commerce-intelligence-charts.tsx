"use client";

import { useEffect, useId, useRef } from "react";
import { useRouter } from "next/navigation";
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
  useActiveTooltipLabel,
  useIsTooltipActive,
} from "recharts";
import type { AnalyticsBreakdownRow, AnalyticsTrendRow } from "@/lib/api";
import { formatMoney, statusLabel } from "@/lib/format";
import type { AccountDirectory } from "@/lib/account-directory";
import { TREND_WINDOW, isIsolated, visibleTrend } from "@/lib/trend";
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
function isolatedDot(data: AnalyticsTrendRow[], key: "actual_commission" | "final_received", color: string) {
  const values = data.map((row) => row[key]);
  return function renderDot({ cx, cy, index }: { cx?: number; cy?: number; index?: number }) {
    if (cx == null || cy == null || index == null || !isIsolated(values, index)) return null;
    return <circle cx={cx} cy={cy} r={4} fill={color} data-period={data[index].period} />;
  };
}

function tooltipLabel(label: string, row: AnalyticsTrendRow | undefined, clickable: boolean) {
  if (row?.coverage === "not_imported") return `${label} · Chưa nhập`;
  const missing = row?.coverage === "partial" ? ` · Thiếu dữ liệu: ${(row.missing_accounts ?? []).join(", ")}` : "";
  return `${label}${missing}${clickable ? " · Bấm để xem đơn" : ""}`;
}

// Reports the day the tooltip shows from inside the chart, where recharts' hooks can read it.
function ActiveLabelSync({ onChange }: { onChange: (label: string | undefined) => void }) {
  const label = useActiveTooltipLabel();
  const active = useIsTooltipActive();
  useEffect(() => onChange(active && label != null ? String(label) : undefined), [active, label, onChange]);
  return null;
}

export function CommissionTrendChart({ rows, periodHref }: { rows: AnalyticsTrendRow[]; periodHref?: (period: string) => string }) {
  const data = visibleTrend(rows);
  const titleId = useId();
  const descriptionId = useId();
  const router = useRouter();
  const activeLabel = useRef<string | undefined>(undefined);
  const openPeriod = (label: unknown) => {
    const row = data.find((item) => item.period === String(label));
    // A not-imported day has no orders to open.
    if (periodHref && row && row.coverage !== "not_imported") router.push(periodHref(row.period));
  };
  return (
    // recharts' accessibilityLayer moves the tooltip with the arrow keys; Enter opens the day it shows.
    <figure className={styles.chart} role="group" aria-labelledby={titleId} aria-describedby={descriptionId} onKeyDown={periodHref ? (event) => { if (event.key === "Enter") openPeriod(activeLabel.current); } : undefined}>
      <figcaption id={titleId} className="sr-only">Xu hướng hoa hồng thực tế và tiền đã nhận</figcaption>
      <p id={descriptionId} className="sr-only">{`Biểu đồ vùng hiển thị tối đa ${TREND_WINDOW} kỳ gần nhất; ngày chưa nhập để trống, không tính là 0.${periodHref ? " Dùng phím mũi tên để chọn ngày, Enter để xem đơn." : ""} Bảng dữ liệu tương đương nằm ngay sau biểu đồ.`}</p>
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
          <XAxis dataKey="period" tickLine={false} axisLine={false} minTickGap={28} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          <YAxis tickFormatter={(value) => compactMoneyTick(Number(value))} tickLine={false} axisLine={false} width={56} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
          {/* filterNull off: a not-imported day must still open its tooltip to say so. */}
          {/* Wraps: a partial day's label names its missing accounts and must fit a 320px screen. */}
          <Tooltip contentStyle={{ ...tooltipStyle, whiteSpace: "normal", overflowWrap: "anywhere", maxWidth: 220 }} filterNull={false} formatter={(value, _name, item) => [value == null ? "—" : formatMoney(Number(value)), item.dataKey === "actual_commission" ? "Hoa hồng" : "Đã nhận"]} labelFormatter={(label, payload) => tooltipLabel(String(label), payload?.[0]?.payload, Boolean(periodHref))} labelStyle={{ color: "var(--text-primary)" }} itemStyle={{ color: "var(--text-primary)" }} />
          <Area type="monotone" dataKey="actual_commission" name="Hoa hồng thực tế" stroke="var(--chart-cyan)" fill="var(--chart-cyan-soft)" strokeWidth={2.5} dot={isolatedDot(data, "actual_commission", "var(--chart-cyan)")} activeDot={{ r: 4 }} isAnimationActive={false} />
          <Area type="monotone" dataKey="final_received" name="Đã nhận" stroke="var(--chart-lime)" fill="transparent" strokeWidth={2} dot={isolatedDot(data, "final_received", "var(--chart-lime)")} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </figure>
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

const statusColors = [
  "var(--chart-lime)",
  "var(--chart-amber)",
  "var(--chart-coral)",
  "var(--chart-cyan)",
  "var(--chart-neutral)",
];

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
            {data.map((row, index) => <Cell key={row.status ?? index} fill={statusColors[index % statusColors.length]} />)}
          </Bar>
        </BarChart>
      </ResponsiveContainer>
    </figure>
  );
}
