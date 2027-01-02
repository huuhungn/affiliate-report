"use client";

import { useId } from "react";
import { CartesianGrid, Line, LineChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { RaceMonth } from "@/lib/engine/race";
import { compactMoney, formatMoney } from "@/lib/format";
import { markerLabel } from "@/lib/race-marker";
import styles from "./race.module.css";

type Props = {
  /** Days of this month. */
  days: number;
  /** This month so far; empty when nothing of it is imported. */
  current: readonly number[];
  ghost: RaceMonth | null;
  ghostName: string;
  currentName: string;
};

/** A runner's mark at the day both are compared at, named beside it so color is not the only way to tell them apart. */
function marker(label: string, at: number, days: number, above: boolean, low: boolean, kind: "now" | "ghost") {
  return function Marker({ cx, cy }: { cx?: number; cy?: number }) {
    if (cx == null || cy == null) return <g />;
    const { dx, dy, anchor } = markerLabel(at, days, above, low);
    return (
      <g className={styles.marker} data-kind={kind}>
        <circle cx={cx} cy={cy} r={6} />
        <text x={cx + dx} y={cy + dy} textAnchor={anchor}>{label}</text>
      </g>
    );
  };
}

const capitalized = (name: string) => name.charAt(0).toUpperCase() + name.slice(1);

/** Round money ticks from 0 to just above the highest point, so the race fills the plot. */
function moneyTicks(peak: number) {
  if (peak <= 0) return undefined;
  const base = 10 ** Math.floor(Math.log10(peak / 4));
  const step = [1, 2, 2.5, 5, 10].find((times) => times * base >= peak / 4)! * base;
  return Array.from({ length: Math.ceil(peak / step) + 1 }, (_, index) => index * step);
}

export function RaceChart({ days, current, ghost, ghostName, currentName }: Props) {
  const titleId = useId();
  const descriptionId = useId();
  const length = Math.max(days, ghost?.cumulative.length ?? 0);
  const rows = Array.from({ length }, (_, index) => ({ day: index + 1, now: current[index] ?? null, then: ghost?.cumulative[index] ?? null }));
  const day = current.length;
  const now = day ? current[day - 1] : null;
  const thenAt = ghost && day ? Math.min(day, ghost.cumulative.length) : 0;
  const then = thenAt ? ghost!.cumulative[thenAt - 1] : null;
  const ahead = now !== null && then !== null && now >= then;
  const ticks = moneyTicks(Math.max(0, ...current, ghost?.total ?? 0, ...(ghost?.cumulative ?? [])));
  // A name below its mark needs about a tenth of the plot's height.
  const low = (value: number) => !ticks || value < ticks[ticks.length - 1] * 0.1;
  const title = ghost ? `Hoa hồng cộng dồn theo ngày: ${currentName} và ${ghostName}` : `Hoa hồng cộng dồn theo ngày: ${currentName}`;
  return (
    <>
      <div className={styles.legend} role="group" aria-label="Chú giải biểu đồ">
        {day ? <span data-series="now">{capitalized(currentName)}</span> : null}
        {ghost ? <span data-series="ghost">Bóng {ghostName}</span> : null}
      </div>
      {/* recharts' accessibilityLayer moves the tooltip with the arrow keys. */}
      <figure className={styles.chart} aria-labelledby={titleId} aria-describedby={descriptionId}>
        <figcaption id={titleId} className="sr-only">{title}</figcaption>
        <p id={descriptionId} className="sr-only">{`Trục ngang là ngày trong tháng.${day ? ` Đường liền là ${currentName} đến ngày ${day}.` : ""}${ghost ? ` Đường nét đứt là cả ${ghostName}; vạch đích là tổng của tháng đó.` : ""} Bảng số liệu ở ngay dưới biểu đồ.`}</p>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={rows} margin={{ top: 24, right: 12, left: 0, bottom: 4 }} accessibilityLayer>
            <CartesianGrid stroke="var(--chart-grid)" vertical={false} />
            <XAxis dataKey="day" type="number" domain={[1, length]} ticks={[1, 5, 10, 15, 20, 25, length]} interval="preserveStartEnd" tickLine={false} axisLine={false} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
            <YAxis tickFormatter={(value) => compactMoney(Number(value))} tickLine={false} axisLine={false} width={56} ticks={ticks} domain={ticks ? [0, ticks[ticks.length - 1]] : undefined} tick={{ fill: "var(--text-muted)", fontSize: 12 }} />
            <Tooltip
              contentStyle={{ background: "var(--surface-raised)", border: "1px solid var(--border-strong)", borderRadius: "var(--radius-control)", color: "var(--text-primary)", boxShadow: "var(--shadow-popover)" }}
              labelStyle={{ color: "var(--text-primary)" }}
              itemStyle={{ color: "var(--text-primary)", paddingTop: 1, paddingBottom: 1 }}
              labelFormatter={(value) => `Ngày ${value}`}
              formatter={(value) => formatMoney(Number(value))}
            />
            {ghost && ghost.total > 0 ? <ReferenceLine y={ghost.total} stroke="var(--chart-neutral)" strokeDasharray="2 4" label={{ value: `Đích ${compactMoney(ghost.total)}`, position: "insideTopLeft", fill: "var(--text-muted)", fontSize: 12 }} /> : null}
            {ghost ? <Line type="monotone" dataKey="then" name={`Bóng ${ghostName}`} className={styles.ghostLine} stroke="var(--chart-neutral)" strokeWidth={2} strokeDasharray="6 5" dot={false} isAnimationActive={false} /> : null}
            {/* pathLength 1 lets the stylesheet draw the line in once. */}
            {day ? <Line type="monotone" dataKey="now" name={currentName} className={styles.nowLine} pathLength={1} stroke="var(--chart-cyan)" strokeWidth={3.5} strokeLinecap="round" dot={false} isAnimationActive={false} /> : null}
            {/* The gap between the two runners at the compared day. */}
            {now !== null && then !== null ? <ReferenceLine segment={[{ x: day, y: now }, { x: thenAt, y: then }]} stroke={ahead ? "var(--status-success-text)" : "var(--interactive-primary)"} strokeWidth={4} ifOverflow="visible" /> : null}
            {then !== null ? <ReferenceDot x={thenAt} y={then} ifOverflow="visible" shape={marker(ghostName, thenAt, length, !ahead, low(then), "ghost")} /> : null}
            {now !== null ? <ReferenceDot x={day} y={now} ifOverflow="visible" shape={marker("Bạn", day, length, ahead || then === null, low(now), "now")} /> : null}
          </LineChart>
        </ResponsiveContainer>
      </figure>
      <details className={styles.disclosure}>
        <summary>Xem bảng theo ngày</summary>
        <div className={styles.tableWrap} role="region" aria-label="Bảng hoa hồng cộng dồn theo ngày" tabIndex={0}>
          <table>
            <caption className="sr-only">{title}</caption>
            <thead><tr><th scope="col">Ngày</th>{day ? <th scope="col">{capitalized(currentName)}</th> : null}{ghost ? <th scope="col">{capitalized(ghostName)}</th> : null}{day && ghost ? <th scope="col">Chênh</th> : null}</tr></thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.day}>
                  <th scope="row">{row.day}</th>
                  {day ? <td>{formatMoney(row.now)}</td> : null}
                  {ghost ? <td>{formatMoney(row.then)}</td> : null}
                  {day && ghost ? <td>{row.now === null || row.then === null ? "—" : formatMoney(row.now - row.then)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </details>
    </>
  );
}
