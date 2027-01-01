"use client";

import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { LoadError, Skeleton } from "@/components/ui";
import { AppDialog, IconButton, SegmentedControl } from "@/components/ui-system";
import { loadAnalytics, loadCashflow, loadMonthlyKpi, loadMovers, loadOrderMonths } from "@/lib/api";
import { wholeMonth } from "@/lib/format";
import { amountsHidden } from "@/lib/hide-amounts";
import { monthName, monthRecap, neighbourMonths, recapFigure, type RecapData, type RecapPanel } from "@/lib/month-recap";
import { renderRecapCard } from "@/lib/recap-image";
import { useApi } from "@/lib/use-api";
import { yearRecap } from "@/lib/year-recap";
import type { MonthRecapScope } from "./month-recap";
import { SummaryImage } from "./summary-image";
import styles from "./month-recap-dialog.module.css";

/** `period` is a month (YYYY-MM) or a year (YYYY). */
const isYear = (period: string) => period.length === 4;
const nameOf = (period: string) => (isYear(period) ? `năm ${period}` : monthName(period));

type Loaded = RecapData & { firstMonths: Record<string, string | null> };

async function loadRecap(accounts: string[], period: string): Promise<Loaded> {
  if (isYear(period)) {
    const [analytics, cash] = await Promise.all([loadAnalytics({ accounts, start: `${period}-01-01`, end: `${period}-12-31` }), loadCashflow(accounts)]);
    const counted = (analytics.data_quality.range_coverage ?? []).map((row) => row.account);
    const firstMonths = Object.fromEntries(await Promise.all(counted.map(async (account) => [account, (await loadOrderMonths([account]))[0] ?? null] as const)));
    return { analytics, kpi: [], cash, movers: null, firstMonths };
  }
  const { start, end } = wholeMonth(period);
  const scope = { accounts, start, end };
  const [analytics, kpi, cash] = await Promise.all([loadAnalytics(scope), loadMonthlyKpi(scope), loadCashflow(accounts)]);
  const previous = analytics.previous_period;
  return { analytics, kpi: kpi.items, cash, firstMonths: {}, movers: previous && !previous.partial ? await loadMovers(scope, previous.range) : null };
}

export function MonthRecapDialog({ accounts, selectedAccounts, accountLabels, accountLabel, statusFiltered, lastMonth, openYear, onClose }: MonthRecapScope & {
  /** The month that ended most recently: where the dialog opens and as far as it goes. */
  lastMonth: string;
  /** Opens on the year of `lastMonth`, which ended with it. */
  openYear: boolean;
  onClose: () => void;
}) {
  const [period, setPeriod] = useState(openYear ? lastMonth.slice(0, 4) : lastMonth);
  const yearly = isYear(period);
  const kind = yearly ? "năm" : "tháng";
  const hideNamesState = useState(false);
  const { data, error, retry } = useApi<Loaded>(`month-recap:${JSON.stringify([accounts, period])}`, () => loadRecap(accounts, period), "Không thể tải tổng kết.");
  const months = useApi<string[]>(`month-recap-months:${JSON.stringify(accounts)}`, () => loadOrderMonths(accounts), "Không thể tải danh sách tháng.");
  // Only a year that is over: the running one would change with every file.
  const lastYear = lastMonth.endsWith("-12") ? lastMonth.slice(0, 4) : String(Number(lastMonth.slice(0, 4)) - 1);
  const years = (months.data ?? []).map((item) => item.slice(0, 4)).filter((item) => item <= lastYear);
  const { older, newer } = yearly ? neighbourMonths(years, period, lastYear) : neighbourMonths(months.data ?? [], period, lastMonth);
  const recapOf = (loaded: Loaded, hideAccountNames = false) => {
    const input = { ...loaded, accountLabels, accountLabel, selectedAccounts, hidden: amountsHidden() };
    return yearly ? yearRecap({ ...input, year: period }, hideAccountNames) : monthRecap({ ...input, month: period }, hideAccountNames);
  };
  const recap = data && recapOf(data);

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={`Tổng kết ${kind}`}
      description={`${accountLabels.join(" + ")}${statusFiltered ? " · tính mọi trạng thái đơn" : ""}`}
      className={styles.dialog}
      footer={data && recap?.panels.length ? (
        <SummaryImage scope={JSON.stringify([accounts, period])} model={(hideAccountNames) => recapOf(data, hideAccountNames)} render={renderRecapCard} saveLabel="Lưu ảnh" shareLabel="Chia sẻ" androidLabel="Chia sẻ" hideNamesState={hideNamesState} />
      ) : undefined}
    >
      {/* There from the start, so the month under it does not move when the list of months arrives. */}
      {yearly || years.length || !months.data ? (
        <SegmentedControl aria-label="Tổng kết theo">
          <button type="button" aria-pressed={!yearly} onClick={() => { if (yearly) setPeriod(lastMonth); }}>Tháng</button>
          <button type="button" aria-pressed={yearly} disabled={!yearly && !years.length} onClick={() => { if (!yearly) setPeriod(lastYear); }}>Năm</button>
        </SegmentedControl>
      ) : null}
      <div className={styles.months}>
        <Step to={older} label={older ? `Xem ${nameOf(older)}` : months.data ? `Không có ${kind} trước đó` : `Chưa có danh sách ${kind}`} onStep={setPeriod}><ChevronLeft size={20} aria-hidden="true" /></Step>
        <h3 aria-live="polite">{yearly ? `Năm ${period}` : `Tháng ${period.slice(5)}/${period.slice(0, 4)}`}</h3>
        <Step to={newer} label={newer ? `Xem ${nameOf(newer)}` : `Không có ${kind} sau đó`} onStep={setPeriod}><ChevronRight size={20} aria-hidden="true" /></Step>
      </div>
      {error && !data ? <LoadError inline message={error} onRetry={() => { retry(); months.retry(); }} />
        : !recap ? <div className={styles.waiting}><Skeleton rows={1} label={`Đang tổng kết ${kind}`} /></div>
        : recap.empty ? <p className={styles.empty}>{recap.empty}</p>
        : <Panels key={period} panels={recap.panels} warnings={recap.warnings} />}
    </AppDialog>
  );
}

/** Stays in place and keeps the keyboard focus when there is nowhere further to go. */
function Step<T>({ to, label, onStep, children }: { to: T | null; label: string; onStep: (to: T) => void; children: ReactNode }) {
  return <IconButton label={label} aria-disabled={to === null || undefined} className={styles.step} onClick={() => { if (to !== null) onStep(to); }}>{children}</IconButton>;
}

function Panels({ panels, warnings }: { panels: RecapPanel[]; warnings: string[] }) {
  const track = useRef<HTMLDivElement>(null);
  // `entered` is the panel a button or a key brought in: it fades in and counts up. A swiped one already moves with the finger.
  const [view, setView] = useState({ index: 0, entered: 0 });
  // An import undone on another device can take a panel away while the last one is open.
  const index = Math.min(view.index, panels.length - 1);
  const { entered } = view;

  function go(next: number) {
    if (next < 0 || next >= panels.length) return;
    setView({ index: next, entered: next });
    if (track.current) track.current.scrollLeft = next * track.current.clientWidth;
  }

  useEffect(() => {
    // On the window, because the dialog opens with the focus on its close button, outside this component.
    const onKey = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
      // The command palette can open on top; its arrows are its own.
      if (!track.current?.closest('[role="dialog"]')?.contains(event.target as Node)) return;
      event.preventDefault();
      go(index + (event.key === "ArrowRight" ? 1 : -1));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const current = panels[index];
  return (
    <>
      <div
        ref={track}
        className={styles.track}
        role="group"
        aria-label="Các phần của tổng kết"
        tabIndex={0}
        onScroll={(event) => {
          const next = Math.round(event.currentTarget.scrollLeft / event.currentTarget.clientWidth);
          setView((view) => (view.index === next ? view : { index: next, entered: -1 }));
        }}
      >
        {panels.map((panel, position) => (
          <section key={panel.id} className={styles.panel} inert={position !== index} data-entered={position === entered || undefined} data-testid={`recap-${panel.id}`}>
            <h4>{panel.label}</h4>
            {/* A new figure is a new element: the count-up must never put back an older one, least of all an amount just hidden. */}
            <Figure key={recapFigure(panel)} panel={panel} play={position === entered} />
            {panel.subject ? <p className={styles.subject}>{panel.subject}</p> : null}
            <p>{panel.sentence}</p>
            {panel.note ? <p className={styles.note}>{panel.note}</p> : null}
            {position === 0 ? warnings.map((warning) => <p key={warning} className={styles.warning}>{warning}</p>) : null}
          </section>
        ))}
      </div>
      <div className={styles.progress}>
        <Step to={index > 0 ? index - 1 : null} label="Phần trước" onStep={go}><ChevronLeft size={20} aria-hidden="true" /></Step>
        <span className={styles.dots} aria-hidden="true">{panels.map((panel, position) => <i key={panel.id} data-current={position === index || undefined} />)}</span>
        <p className="sr-only" role="status">{`${index + 1}/${panels.length} ${current.label}: ${recapFigure(current)}`}</p>
        <Step to={index < panels.length - 1 ? index + 1 : null} label="Phần sau" onStep={go}><ChevronRight size={20} aria-hidden="true" /></Step>
      </div>
    </>
  );
}

const COUNT_MS = 220;

/** Counts up to the figure the first time a button or a key brings its panel in; the final text is always what React rendered. */
function Figure({ panel, play }: { panel: RecapPanel; play: boolean }) {
  const node = useRef<HTMLElement>(null);
  const counted = useRef(false);
  const text = recapFigure(panel);

  useLayoutEffect(() => {
    const target = node.current?.firstChild;
    if (!play || counted.current || !target || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    counted.current = true;
    const started = performance.now();
    let frame = 0;
    const step = (now: number) => {
      const done = Math.min(1, Math.max(0, now - started) / COUNT_MS);
      target.nodeValue = done < 1 ? recapFigure(panel, panel.value * (1 - (1 - done) ** 3)) : text;
      if (done < 1) frame = requestAnimationFrame(step);
    };
    step(started);
    return () => {
      cancelAnimationFrame(frame);
      target.nodeValue = text;
    };
    // Once per panel: a later render of the same figure must not start it again.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [play]);

  return <strong ref={node} className={styles.figure} style={{ "--length": text.length } as CSSProperties}>{text}</strong>;
}
