"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import clsx from "clsx";
import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from "react";
import { Popover } from "radix-ui";
import { ArrowDown, ArrowUp, ChevronDown, Copy, Eye, EyeOff, Share2, SlidersHorizontal } from "lucide-react";
import {
  AccountFreshness,
  AnalyticsResponse,
  CurrentUser,
  DataRange,
  ImportHistoryRow,
  MonthlyKpiRow,
  OverviewRow,
  RangeCoverage,
  TargetRow,
  loadAnalytics,
  loadDashboard,
  loadImportHistory,
  loadMonthlyKpi,
  loadPayoutForecast,
  loadFilmNext,
  loadVideoLife,
  loadWidgetCommission,
  type FilmNext,
  type VideoLife,
  whenHistoryLoaded,
  type PayoutForecast,
  loadTargets,
  periodOrdersHref,
  queryString,
  rowOrdersHref,
  type DashboardWidget,
  type KpiDefinition,
  type UiPreferences,
} from "@/lib/api";
import { KpiHelp } from "@/components/kpi-help";
import { amountsHidden } from "@/lib/hide-amounts";
import { nameOnlyAccount, UrlFilters } from "@/components/filters";
import { LoadError, Skeleton, canWrite } from "@/components/ui";
import { DataRangeHint } from "@/components/data-range-hint";
import { AppTooltip, Badge, Button } from "@/components/ui-system";
import { RecentImports } from "@/components/recent-imports";
import { AccountContribution } from "@/components/account-contribution";
import { PayoutForecastPanel, PayoutForecastPending, aboutMoney } from "@/components/payout-forecast";
import { AccountIdentity } from "@/components/account-identity";
import { RowLink, rowLinkHost } from "@/components/row-link";
import { useApi } from "@/lib/use-api";
import { useNarrowViewport } from "@/lib/use-media-query";
import { DECIDED_STATUSES } from "@/lib/refusals";
import { ordersPerDayNeeded, ownAccountPace, ownAccountTargets, ownForecast, unimportedAccounts, videoGap } from "@/lib/target-draft";
import { copyText } from "@/lib/clipboard";
import { qualityIssueCount } from "@/lib/data-quality";
import { previousMonth, achievementTone, agingBucketLabel, currentMonth, wholeMonth, errorMessage, formatDateTime, formatDay, formatMoney, receivedGapText, formatRelativeTime, freshnessState, fullyImportedAccounts, integer, monthsBack, monthsInRange, percent, ringPercent, statusLabel, targetPercent, vietnamToday } from "@/lib/format";
import { dashboardSummaryText, importGapsText, summaryCardModel } from "@/lib/summary";
import { renderSummaryCard } from "@/lib/summary-image";
import { COVERAGE_ESTIMATE, TREND_EMPTY_MESSAGE, TREND_SERIES, WINDOW_EMPTY_LEAD, comparisonNote, coverageText, hasCoverageGaps, hasDailyTarget, hasPreviousDay, previousText, targetResultText, trendWindowState, type TrendSeriesKey } from "@/lib/trend";
import type { AccountDirectory } from "@/lib/account-directory";
import { streakModel } from "@/lib/streaks";
import { DashboardFirstRun } from "./dashboard-first-run";
import { StreaksCard, streakHint } from "./dashboard-streaks";
import { cardLastDay, monthBehind, slowPaceAlert, todayPace } from "@/lib/today-card";
import { TodayCard } from "./today-card";
import { TargetNote } from "./target-note";
import type { WidgetCommission } from "@/lib/home-widget";
import { MonthRecapDialog, MonthRecapEntry, useRecapInvitation, type MonthRecapScope } from "./month-recap";
import { SummaryImage } from "./summary-image";
import styles from "./dashboard.module.css";

const CommissionTrendChart = dynamic(
  () => import("@/components/commerce-intelligence-charts").then((module) => module.CommissionTrendChart),
  { ssr: false, loading: () => <div className={styles.chartLoading} role="status" aria-label="Đang dựng biểu đồ" /> },
);

const RECENT_IMPORTS = 5;

type DashboardData = {
  overview: OverviewRow[];
  kpi: MonthlyKpiRow[];
  analytics: AnalyticsResponse;
  history: ImportHistoryRow[];
  targets: TargetRow[];
  dataRange: DataRange | null;
};

/** What the period does not change: loaded after the headline, and only again for another scope or day. */
type LongRangeData = { streakDays: AnalyticsResponse["trend"]; forecast: PayoutForecast; recent: WidgetCommission; posting: VideoLife["best_daypart"]; film: FilmNext | undefined };

type ActionAlert = {
  tone: "success" | "warning" | "danger" | "info";
  title: string;
  copy: string;
  href: string;
  action: string;
};

type DashboardHomeProps = {
  user: CurrentUser;
  filters: UrlFilters;
  accounts: string[];
  directory: AccountDirectory;
  preferences: UiPreferences;
  onPreferencesChange: (changes: Partial<Pick<UiPreferences, "dashboard_layout">>) => Promise<void>;
  kpiDefinitions?: Record<string, KpiDefinition>;
};

export function DashboardHome(props: DashboardHomeProps) {
  if (!props.accounts.length) {
    return <DashboardFirstRun user={props.user} setup={{ hasAccounts: false, hasImports: false, hasTarget: false }} />;
  }

  return <DashboardDataView {...props} />;
}

function DashboardDataView({ user, filters, accounts, directory, preferences, onPreferencesChange, kpiDefinitions = {} }: DashboardHomeProps) {
  // Only the numbers read the only account by name; links, setup steps and sample alerts keep the scope of the address.
  const scope = { accounts: nameOnlyAccount(filters, accounts).accounts, statuses: filters.statuses, start: filters.start, end: filters.end };
  const onboardingMonth = currentMonth();
  const { data, error, loading, stale, retry } = useApi<DashboardData>(
    `dashboard-v2:${JSON.stringify([scope.accounts, filters.accounts, filters.statuses, filters.start, filters.end, onboardingMonth])}`,
    async () => {
      const [dashboard, monthly, analytics, imports, targets] = await Promise.all([
        loadDashboard(scope),
        loadMonthlyKpi(scope),
        loadAnalytics(scope),
        loadImportHistory(100, filters.accounts),
        loadTargets(onboardingMonth, filters.accounts.length ? filters.accounts : undefined),
      ]);
      return { overview: dashboard.overview, kpi: monthly.items, analytics, history: imports.items, targets: targets.items, dataRange: dashboard.dataRange };
    },
    "Không thể tải trung tâm điều hành.",
  );
  const today = vietnamToday();
  const longRange = useApi<LongRangeData>(
    `dashboard-long-range:${JSON.stringify([scope.accounts, filters.accounts, filters.statuses, today])}`,
    async () => {
      // This half is the heavy one: the headline renders and paints before it is computed.
      await whenHistoryLoaded();
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      const [year, forecast, recent, videos, films] = await Promise.all([
        // Streaks and records of "7 days" would be no records at all: they always read the last twelve months.
        loadAnalytics({ accounts: scope.accounts, statuses: filters.statuses, start: `${monthsBack(11)}-01`, end: today }),
        loadPayoutForecast(filters.accounts),
        loadWidgetCommission(today),
        loadVideoLife({ accounts: filters.accounts }),
        // Only a hint: without it the card says when to post, and the rest of this half is not lost with it.
        loadFilmNext(filters.accounts).catch(() => {
          console.warn("The film-again suggestion was not loaded.");
          return [];
        }),
      ]);
      return { streakDays: year.trend, forecast, recent, posting: videos.best_daypart, film: films[0] };
    },
    "Không thể tính chuỗi ngày và tiền sắp về.",
  );
  const compactDashboard = useNarrowViewport();
  const [trendSeries, setTrendSeries] = useState<TrendSeriesKey>(TREND_SERIES[0].key);
  // Held here: the share menu takes the summary image away when it closes, and this page when it loads.
  const hideNames = useState(false);

  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={4} tall label="Đang tải trung tâm điều hành" />;

  const { overview, kpi, analytics, history, targets, dataRange } = data;
  const forecast = longRange.data?.forecast;
  const summary = analytics.summary;
  // A partly imported previous range is no baseline: show which accounts are missing instead of a delta.
  const previousPartial = analytics.previous_period?.partial ?? false;
  const viewedGap = analytics.viewed_gap;
  const noComparison = comparisonNote(analytics.previous_period, viewedGap);
  const previous = noComparison ? undefined : analytics.previous_period?.summary;
  const missingPrevious = [...new Set(analytics.previous_period?.missing.map((gap) => directory.label(gap.account)))].join(", ");
  // One click to a like-for-like comparison: the API's scope minus the accounts with a previous-range gap.
  const comparableAccounts = previousPartial ? fullyImportedAccounts(analytics.filters.accounts, analytics.previous_period?.missing ?? []).filter((account) => !analytics.coverage?.never_imported.includes(account)) : [];
  const comparableHref = `/${queryString({ month: filters.month, start: filters.start, end: filters.end, account: comparableAccounts, status: filters.statuses })}`;
  const periodHref = (period: string) => periodOrdersHref(period, analytics.filters.group_by, { accounts: filters.accounts, statuses: filters.statuses }, analytics.filters);
  const total = filters.accounts.length === 1
    ? overview.find((row) => row.account === filters.accounts[0])
    : overview.find((row) => row.account === "ALL");
  // The ALL row carries the scope's target for one named account too, by the same rule as the pace rows
  // (reports._daily_target_resolver), so the ring never reads a different target from the pace.
  const activeKpi = kpi.find((row) => row.account === "ALL");
  const accountLabels = filters.accounts.length ? filters.accounts.map((account) => directory.label(account)) : [directory.label("ALL")];
  const selectedLabel = accountLabels.join(" + ");
  const wholeScope = filters.accounts.length === 0 || filters.accounts.length === accounts.length;
  const setup = { hasAccounts: accounts.length > 0, hasImports: history.length > 0, hasTarget: targets.some((target) => target.account === "ALL" || accounts.includes(target.account)) };

  if (wholeScope && (!setup.hasAccounts || !setup.hasImports)) return <DashboardFirstRun user={user} setup={setup} />;

  const targetAchievement = analytics.target?.achievement ?? activeKpi?.target_achievement ?? null;
  const progress = Math.max(0, Math.min((targetAchievement ?? 0) * 100, 100));
  const monthlyTarget = analytics.target?.monthly_target ?? activeKpi?.monthly_target ?? null;
  // A missing (or zero) target is "no target", never a 0 % ring that reads as failure.
  const hasTarget = Boolean(monthlyTarget);
  const ownTargets = ownAccountTargets(kpi);
  const ownPace = !hasTarget && analytics.target ? ownAccountPace(kpi, analytics.target.remaining_days, unimportedAccounts(analytics), analytics.target.unfinished_commission, analytics.target.finished_days) : null;
  const behind = monthBehind(analytics.target, ownPace ? ownPace.achievement : analytics.target?.pace_achievement);
  const remaining = ownPace ? ownPace.remaining : analytics.target?.remaining;
  const perDay = ownPace ? ownPace.perDay : analytics.target?.required_per_remaining_day;
  // Beside the targets of some accounts, the forecast is of those accounts too.
  const projected = ownPace && analytics.target?.projected_month_end != null
    // Not imported this month: no forecast, rather than one of 0.
    ? ownPace.achievement == null ? null : ownForecast(kpi, ownPace.accounts, analytics.target)
    : analytics.target?.projected_month_end;
  const ordersPerDay = ordersPerDayNeeded(perDay, summary, analytics.account_breakdown, ownPace?.accounts ?? null);
  // Across months the KPI row carries the whole range's target (collapse_kpi_to_scope sums each month's),
  // while month-end pace only exists inside one month.
  const rangeMonths = monthsInRange(filters.start, filters.end);
  const crossMonth = rangeMonths.length > 1;
  const orderDelta = previous ? summary.orders - previous.orders : null;
  const commissionDelta = previous ? summary.actual_commission - previous.actual_commission : null;
  // "Không có gì để nói" = mọi con số của khối đều bằng 0, chứ không phải thiếu dữ liệu.
  const qualityIssues = qualityIssueCount(analytics.data_quality);
  // An account whose imports do not cover the viewed range needs an import as much as a stale one.
  const notFullyImported = new Set((analytics.data_quality.range_coverage ?? []).filter((row) => row.not_imported.length).map((row) => row.account));
  const importAttention = analytics.data_quality.account_freshness.filter((row) => freshnessState(row) !== "fresh" || notFullyImported.has(row.account)).length;
  // The forecast covers every pending order, also those outside the viewed dates.
  const settlementQuiet = analytics.settlement.pending_lines === 0 && forecast?.pending_lines === 0
    && !(summary.refund_rate ?? 0) && !(summary.ineligible_rate ?? 0);
  const streaks = longRange.data ? streakModel(longRange.data.streakDays) : null;
  const layout = preferences.dashboard_layout;
  // The card's pace is this month's: only the view of the whole running month knows what a day still needs.
  const thisMonth = wholeMonth(currentMonth());
  const cardPace = filters.start === thisMonth.start && filters.end === thisMonth.end
    ? todayPace(perDay, analytics.target?.remaining_days, hasTarget, ownPace?.accounts ?? null, behind)
    : null;
  const slowPerDay = slowPaceAlert(behind, perDay, cardPace, cardLastDay(longRange.data?.recent, cardPace, filters.accounts, accounts), today, longRange.loading);
  const videos = videoGap({ start: filters.start, end: filters.end, today, target: analytics.target, rows: kpi, own: ownPace?.accounts ?? null, unimported: unimportedAccounts(analytics), notFullyImported: [...notFullyImported] });
  const widgetStyle = (id: DashboardWidget): CSSProperties => ({ order: layout.order.indexOf(id), display: layout.hidden.includes(id) ? "none" : undefined });

  // On a phone the numbers come before the comparison and the buttons, or the first screen does not show them all.
  const comparison = (
    <div className={styles.context} aria-label="Phạm vi so sánh">
      <strong>{selectedLabel}</strong>
      {previousPartial ? (
        <>
          <AppTooltip label={`Kỳ trước chưa nhập đủ: ${missingPrevious}`}>
            {/* Focusable so keyboard users can open the full list too. */}
            <span className={styles.missingPrevious} tabIndex={0} data-testid="previous-missing">Kỳ trước chưa nhập đủ: {missingPrevious}</span>
          </AppTooltip>
          {comparableAccounts.length ? <Link className={styles.link} href={comparableHref}>So sánh {comparableAccounts.length} tài khoản đã nhập đủ</Link> : null}
        </>
      ) : viewedGap ? (
        <span data-testid="previous-range">{viewedGap.all ? noComparison : `${noComparison}: ${viewedGap.accounts.map((account) => directory.label(account)).join(", ")}`}</span>
      ) : <span data-testid="previous-range">{analytics.previous_period ? `So với ${formatDay(analytics.previous_period.range.start)} – ${formatDay(analytics.previous_period.range.end)}` : "Chưa có kỳ trước để so sánh"}</span>}
    </div>
  );
  const aside = (
    <div className={styles.headingAside}>
      <span className={styles.freshness}>
        <span className={styles.freshnessDot} aria-hidden="true" />
        <span>Dữ liệu cập nhật</span>
        <strong>{formatDateTime(analytics.data_quality.latest_import_at)}</strong>
        <span className={styles.refreshing} aria-live="polite">{stale ? "Đang cập nhật…" : ""}</span>
      </span>
      <ShareMenu
        scope={JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end, amountsHidden()])}
        text={() => dashboardSummaryText({ accountLabels, accountLabel: directory.label, analytics, cancelledCommission: total?.cancelled_commission, kpi: activeKpi }, SUMMARY_FORMAT)}
        recap={{ accounts: scope.accounts, selectedAccounts: filters.accounts, accountLabels, accountLabel: directory.label, statusFiltered: filters.statuses.length > 0 }}
        freshness={analytics.data_quality.account_freshness}
      >
        <SummaryImage hideNamesState={hideNames} scope={JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end])} model={(hideAccountNames) => summaryCardModel({ accountLabels, accountLabel: directory.label, analytics, kpi: activeKpi, selectedAccounts: filters.accounts }, SUMMARY_FORMAT, hideAccountNames)} render={renderSummaryCard} />
      </ShareMenu>
    </div>
  );

  return (
    <div className={styles.page} data-testid="commerce-dashboard">
      {error ? <div className={styles.loadError}><LoadError inline message={error} onRetry={retry} /></div> : null}
      {summary.order_lines === 0 ? <DataRangeHint range={dataRange} className={styles.dataRange} /> : null}
      {wholeScope && !setup.hasTarget ? <DashboardFirstRun user={user} setup={setup} compact /> : null}
      <TodayCard selected={filters.accounts} accounts={accounts} directory={directory} pace={cardPace} recent={longRange.data?.recent} posting={longRange.data?.posting} film={longRange.data?.film} pending={longRange.loading} />
      <section className={styles.pulse} style={widgetStyle("today_pulse")} data-widget-id="today_pulse" aria-labelledby="today-pulse-title">
        <div className={styles.heading}>
          <div className={styles.headingStack}>
            <p className={styles.sectionLabel}>Tóm tắt hiệu suất</p>
            <h2 id="today-pulse-title">Kết quả trong phạm vi đang xem</h2>
            {compactDashboard ? null : comparison}
          </div>
          {compactDashboard ? null : aside}
        </div>
        <div className={styles.metricRail}>
          <PulseMetric primary label="Hoa hồng thực tế" help={kpiDefinitions.actual_commission} value={formatMoney(summary.actual_commission)} delta={commissionDelta == null ? noComparison! : deltaMoney(commissionDelta)} tone={commissionDelta == null ? "neutral" : commissionDelta < 0 ? "danger" : "success"} />
          <PulseMetric label="GMV thực tế" help={kpiDefinitions.actual_gmv} value={formatMoney(summary.actual_gmv ?? total?.actual_gmv)} delta={`Tỷ lệ hoa hồng ${percent(summary.effective_commission_rate)}`} />
          <PulseMetric label="Đơn hàng" help={kpiDefinitions.orders} value={integer.format(summary.orders)} delta={orderDelta == null ? `${integer.format(summary.order_lines)} sản phẩm trong đơn` : deltaCount(orderDelta)} tone={orderDelta == null ? "neutral" : orderDelta < 0 ? "danger" : "success"} />
          <PulseMetric label="Đã nhận cuối cùng" help={kpiDefinitions.final_received} value={formatMoney(summary.final_received)} delta={receivedGapText(summary.final_received_variance, analytics.status_breakdown)} />
        </div>
        {compactDashboard ? comparison : null}
        {compactDashboard ? aside : null}
      </section>

      <section className={clsx(styles.surface, styles.targetPanel)} style={widgetStyle("target_progress")} data-widget-id="target_progress" aria-labelledby="target-progress-title">
          <div className={styles.panelHeading}>
            <div><p className={styles.sectionLabel}>Mục tiêu và dự báo</p><h2 id="target-progress-title">{crossMonth ? "Tiến độ mục tiêu cả phạm vi" : "Khả năng cán đích tháng này"}</h2></div>
            {hasTarget ? <Link className={styles.link} href={scopedHref("/targets", filters)}>Điều chỉnh mục tiêu</Link> : null}
          </div>
          <div className={styles.targetBody}>
            {hasTarget ? (
              <div className={styles.achievement}>
                <ProgressRing value={viewedGap?.all ? null : progress} tone={achievementTone(targetAchievement)} />
                <div className={styles.targetFigures}>
                  <strong>{viewedGap?.all ? "Chưa có dữ liệu" : formatMoney(analytics.target?.actual_commission ?? summary.actual_commission)}</strong>
                  <span>trên {formatMoney(monthlyTarget)} mục tiêu{crossMonth ? ` của ${rangeMonths.length} tháng` : ""}</span>
                  <div className={styles.progressTrack} role="progressbar" aria-label="Tiến độ mục tiêu" aria-valuemin={0} aria-valuemax={100} aria-valuenow={viewedGap?.all ? undefined : Number(progress.toFixed(1))} aria-valuetext={viewedGap?.all ? "Chưa có dữ liệu" : targetPercent(targetAchievement)}><span style={{ width: `${progress}%` }} /></div>
                </div>
              </div>
            ) : (
              <div className={clsx(styles.achievement, styles.noTarget)} data-testid="target-empty">
                <strong>{ownTargets.count ? "Chưa có mục tiêu chung cho phạm vi này" : "Chưa có mục tiêu cho phạm vi này"}</strong>
                {ownTargets.count ? <span data-testid="target-own">{integer.format(ownTargets.count)} tài khoản đã có KPI riêng, tổng {formatMoney(ownTargets.total)}{crossMonth ? ` cho ${rangeMonths.length} tháng` : " mục tiêu"}.</span> : null}
                {canWrite(user) ? (
                  <>
                    <span>{crossMonth ? "Phạm vi gồm nhiều tháng: cần mục tiêu của từng tháng để tính tiến độ." : ownTargets.count && user.role === "owner" ? "Đặt mục tiêu chung để theo dõi tiến độ; trang Mục tiêu lấy được tổng này bằng một nút." : "Đặt mục tiêu tháng để theo dõi tiến độ và nhịp cần đạt."}</span>
                    {crossMonth && rangeMonths.length <= 3 ? (
                      <div className={styles.targetMonths}>
                        {rangeMonths.map((month) => (
                          <Link key={month} className="button-link" href={`/targets/?month=${month}`}>Đặt mục tiêu {month.slice(5)}/{month.slice(0, 4)}</Link>
                        ))}
                      </div>
                    ) : <Link className={`button-link ${styles.targetAction}`} href={`/targets/?month=${rangeMonths[0] ?? filters.month}`}>{crossMonth ? `Đặt mục tiêu từ ${rangeMonths[0].slice(5)}/${rangeMonths[0].slice(0, 4)}` : "Đặt mục tiêu"}</Link>}
                  </>
                ) : <span>Chủ sở hữu hoặc người vận hành sẽ đặt mục tiêu tháng.</span>}
              </div>
            )}
            <div className={styles.pace}>
              {crossMonth ? null : <p className={styles.sectionLabel}>Nhịp cần duy trì</p>}
              {crossMonth ? <p className={styles.paceNote} data-testid="target-month-pace">Dự báo cuối tháng và nhịp cần đạt chỉ tính khi xem trong một tháng.</p> : (
              <dl className={styles.paceList}>
                <PaceRow label="Dự báo cuối tháng" help={kpiDefinitions.projected_month_end} value={formatMoney(projected)} note={videos ? <TargetNote gap={videos.gap} accounts={videos.accounts ?? filters.accounts} names={videos.accounts?.map((account) => directory.label(account)) ?? null} days={videos.days} /> : undefined} />
                <PaceRow label="Còn thiếu" help={kpiDefinitions.remaining} value={formatMoney(remaining)} tone={!hasTarget && !ownPace ? "neutral" : remaining === 0 ? "success" : "warning"} />
                <PaceRow label="Cần đạt mỗi ngày" help={kpiDefinitions.required_per_remaining_day} value={formatMoney(perDay)} note={ordersPerDay === null ? undefined : `khoảng ${integer.format(ordersPerDay)} đơn mỗi ngày`} />
                <PaceRow label="Ngày còn lại" value={analytics.target ? integer.format(analytics.target.remaining_days) : "—"} />
              </dl>
              )}
              {ownPace ? <p className={styles.paceNote} data-testid="target-own-pace">Dự báo cuối tháng, Còn thiếu và Cần đạt mỗi ngày chỉ gồm {integer.format(ownPace.accounts.length)} tài khoản có mục tiêu.</p> : null}
            </div>
          </div>
      </section>

      <ActionCenter directory={directory} history={history} analytics={analytics} filters={filters} behind={behind} slowPacePerDay={slowPerDay} style={widgetStyle("action_alerts")} />

      <DashboardDisclosure
        compact={compactDashboard}
        label="Xu hướng hoa hồng"
        // A dated day trend has a row for every day; a not-imported day is not a time point with data.
        hint={`${integer.format(analytics.trend.filter((row) => row.actual_commission != null).length)} mốc thời gian trong phạm vi`}
        style={widgetStyle("trend")}
        widgetId="trend"
      >
        <section className={styles.secondaryGrid}>
          <article className={clsx(styles.surface, styles.secondaryPanel)}>
            <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Xu hướng</p><h2>Hoa hồng và tiền đã nhận</h2></div><Link className={styles.link} href={scopedHref("/analytics", filters)}>Phân tích sâu</Link></div>
            <TrendBody analytics={analytics} periodHref={periodHref} directory={directory} series={trendSeries} onSeriesChange={setTrendSeries} analyticsHref={scopedHref("/analytics", filters)} writable={canWrite(user)} />
          </article>
        </section>
      </DashboardDisclosure>
      <DashboardDisclosure
        compact={compactDashboard}
        label="Chuỗi ngày và kỷ lục"
        hint={streaks ? streakHint(streaks) : longRange.error ? "Không tính được chuỗi ngày" : "Đang tính chuỗi ngày"}
        quiet={streaks?.status === "empty"}
        style={widgetStyle("streaks")}
        widgetId="streaks"
      >
        <section className={styles.secondaryGrid}>
          <StreaksCard model={streaks} days={longRange.data?.streakDays ?? []} filters={filters} error={longRange.error} onRetry={longRange.retry} />
        </section>
      </DashboardDisclosure>
      <DashboardDisclosure
        compact={compactDashboard}
        label="Đóng góp theo tài khoản"
        hint={analytics.account_breakdown.length <= 1 ? `${directory.label(analytics.account_breakdown[0]?.account ?? "ALL")} chiếm toàn bộ` : `${integer.format(analytics.account_breakdown.length)} tài khoản`}
        quiet={analytics.account_breakdown.length <= 1}
        style={widgetStyle("account_contribution")}
        widgetId="account_contribution"
      >
        <section className={styles.secondaryGrid}>
          <article className={clsx(styles.surface, styles.secondaryPanel)}>
            <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Cơ cấu tài khoản</p><h2>Đóng góp theo tài khoản</h2></div></div>
            {analytics.account_breakdown.length ? <AccountContribution rows={analytics.account_breakdown} directory={directory} /> : <p className={styles.empty}>Chưa có dữ liệu tài khoản.</p>}
          </article>
        </section>
      </DashboardDisclosure>

      <DashboardDisclosure
        compact={compactDashboard}
        label="Dòng tiền đối soát"
        hint={settlementQuiet ? `${integer.format(analytics.settlement.settled_lines)} đơn đã quyết toán, không có dòng chờ` : forecast ? `${integer.format(forecast.pending_lines)} dòng đang chờ${forecast.windows[0].lines ? `, ${aboutMoney(forecast.windows[0].expected)} trong 7 ngày tới` : ""}` : longRange.error ? "Chưa ước tính được tiền sắp về" : "Đang ước tính tiền sắp về"}
        quiet={settlementQuiet}
        style={widgetStyle("settlement")}
        widgetId="settlement"
      >
        <section className={styles.secondaryGrid}>
          <article className={clsx(styles.surface, styles.secondaryPanel)}>
            <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Đối soát</p><h2>Dòng tiền đối soát</h2></div><Link className={styles.link} href={scopedHref("/analytics", filters, "settlement")}>Mở đối soát</Link></div>
            <div className={styles.settlementMetrics}>
              <PulseMetric label="Đã quyết toán" value={integer.format(analytics.settlement.settled_lines)} delta={`Thường mất ${analytics.settlement.median_lag_days ?? "—"} ngày`} />
              <PulseMetric label="Đang chờ" value={integer.format(analytics.settlement.pending_lines)} delta={agingLabel(analytics.settlement.pending_aging)} tone={analytics.settlement.pending_lines ? "warning" : "success"} />
              {/* Not summed with refund_rate: that one counts units, this one order lines. */}
              <PulseMetric label="Dòng không hợp lệ" value={percent(summary.ineligible_rate)} delta={`Mất ${formatMoney(activeKpi?.ineligible_commission)} hoa hồng · hoàn ${percent(summary.refund_rate)} số lượng`} tone="danger" />
            </div>
            {forecast ? <PayoutForecastPanel forecast={forecast} />
              : longRange.error ? <LoadError inline message={longRange.error} onRetry={longRange.retry} />
              : analytics.settlement.pending_lines ? <PayoutForecastPending /> : null}
          </article>
        </section>
      </DashboardDisclosure>
      <DashboardDisclosure
        compact={compactDashboard}
        label="Độ tin cậy dữ liệu"
        hint={qualitySummary(analytics, importAttention)}
        quiet={qualityIssues === 0 && importAttention === 0}
        style={widgetStyle("data_freshness")}
        widgetId="data_freshness"
      >
        <section className={styles.secondaryGrid}>
          <article className={clsx(styles.surface, styles.secondaryPanel)}>
            <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Sức khỏe dữ liệu</p><h2>Độ tin cậy dữ liệu</h2></div><Link className={styles.link} href="/imports">Kiểm tra lần nhập</Link></div>
            <QualityList analytics={analytics} filters={filters} />
            <AccountFreshnessList rows={analytics.data_quality.account_freshness} coverage={analytics.data_quality.range_coverage} directory={directory} />
          </article>
        </section>
      </DashboardDisclosure>

      <DashboardDisclosure compact={compactDashboard} label="Lần nhập gần đây" hint={`${integer.format(Math.min(history.length, RECENT_IMPORTS))} lần gần nhất`} style={widgetStyle("recent_imports")} widgetId="recent_imports">
        <RecentImports rows={history.slice(0, RECENT_IMPORTS)} directory={directory} />
      </DashboardDisclosure>
      <DashboardCustomizer preferences={preferences} onPreferencesChange={onPreferencesChange} />
      <div className={styles.fixedFooter}>
        <DashboardDisclosure compact={compactDashboard} label="Hiệu suất chi tiết" hint={`${integer.format(overview.filter((row) => row.account !== "ALL").length)} tài khoản`}>
          <AccountComparison rows={overview.filter((row) => row.account !== "ALL")} kpi={kpi} filters={filters} directory={directory} />
        </DashboardDisclosure>
      </div>
    </div>
  );
}

const WIDGET_LABELS: Record<DashboardWidget, string> = {
  today_pulse: "Tóm tắt hiệu suất",
  target_progress: "Mục tiêu và dự báo",
  action_alerts: "Trung tâm hành động",
  trend: "Xu hướng hoa hồng",
  streaks: "Chuỗi ngày và kỷ lục",
  account_contribution: "Đóng góp tài khoản",
  settlement: "Đối soát dòng tiền",
  data_freshness: "Độ tin cậy dữ liệu",
  recent_imports: "Lần nhập gần đây",
};

function DashboardCustomizer({ preferences, onPreferencesChange }: { preferences: UiPreferences; onPreferencesChange: (changes: Partial<Pick<UiPreferences, "dashboard_layout">>) => Promise<void> }) {
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const layout = preferences.dashboard_layout;

  async function save(order: DashboardWidget[], hidden: DashboardWidget[]) {
    setSaving(true);
    setError("");
    try {
      await onPreferencesChange({ dashboard_layout: { schema: 1, order, hidden } });
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu bố cục trang Tổng quan."));
    } finally {
      setSaving(false);
    }
  }

  function move(index: number, direction: -1 | 1) {
    const target = index + direction;
    if (target < 0 || target >= layout.order.length) return;
    const order = [...layout.order];
    [order[index], order[target]] = [order[target], order[index]];
    void save(order, layout.hidden);
  }

  function toggle(id: DashboardWidget) {
    const hidden = layout.hidden.includes(id) ? layout.hidden.filter((item) => item !== id) : [...layout.hidden, id];
    void save(layout.order, hidden);
  }

  return (
    <details className={styles.customizer} data-testid="dashboard-customizer" style={{ order: 98 }}>
      <summary><span><SlidersHorizontal size={16} aria-hidden="true" /><strong>Tùy chỉnh Tổng quan</strong></span><small>Ẩn, hiện hoặc đổi thứ tự các khối</small></summary>
      <div className={styles.widgetList} aria-busy={saving}>
        {layout.order.map((id, index) => (
          <div key={id} className={styles.widgetRow} data-widget-control={id}>
            <span><strong>{WIDGET_LABELS[id]}</strong><small>{layout.hidden.includes(id) ? "Đang ẩn" : `Vị trí ${index + 1}`}</small></span>
            <div className={styles.rowActions}>
              <button type="button" disabled={saving || index === 0} onClick={() => move(index, -1)} aria-label={`Đưa ${WIDGET_LABELS[id]} lên`}><ArrowUp size={16} aria-hidden="true" /></button>
              <button type="button" disabled={saving || index === layout.order.length - 1} onClick={() => move(index, 1)} aria-label={`Đưa ${WIDGET_LABELS[id]} xuống`}><ArrowDown size={16} aria-hidden="true" /></button>
              <button type="button" disabled={saving} onClick={() => toggle(id)}>{layout.hidden.includes(id) ? <Eye size={16} aria-hidden="true" /> : <EyeOff size={16} aria-hidden="true" />}{layout.hidden.includes(id) ? "Hiện" : "Ẩn"}</button>
            </div>
          </div>
        ))}
      </div>
      {error ? <p className={styles.error} role="alert">{error}</p> : null}
    </details>
  );
}

/**
 * Thu gọn theo hai lý do độc lập: màn hình hẹp (`compact`), và khối không có gì để nói
 * (`quiet`). Lý do thứ hai dùng lại đúng giao diện tóm tắt đã có cho mobile, nên khối không
 * đổi chỗ và không sinh thêm ngôn ngữ thị giác — chỉ thôi chiếm nguyên một thẻ để nói rằng
 * mọi thứ đều bằng 0. Bấm vào là mở ra như cũ.
 */
function DashboardDisclosure({
  children,
  compact,
  hint,
  label,
  quiet = false,
  style,
  widgetId,
}: {
  children: ReactNode;
  compact: boolean;
  hint: string;
  label: string;
  quiet?: boolean;
  style?: CSSProperties;
  widgetId?: DashboardWidget;
}) {
  const [expanded, setExpanded] = useState(false);
  const collapsible = compact || quiet;
  const open = !collapsible || expanded;

  return (
    <details
      className={styles.disclosure}
      data-testid="dashboard-disclosure"
      data-widget-id={widgetId}
      data-collapsible={collapsible ? "true" : undefined}
      data-quiet={quiet && !compact ? "true" : undefined}
      open={open}
      style={style}
      onToggle={(event) => {
        if (collapsible) setExpanded(event.currentTarget.open);
      }}
    >
      <summary className={styles.disclosureSummary} hidden={!collapsible}>
        <span><strong>{label}</strong><small>{hint}</small></span>
        <ChevronDown className={styles.disclosureChevron} size={18} aria-hidden="true" />
      </summary>
      <div className={styles.disclosureContent}>{children}</div>
    </details>
  );
}

const SUMMARY_FORMAT = { formatDateTime, formatMoney, freshnessState, integer, percent, targetPercent, statusLabel };

/** Everything that sends the figures somewhere, behind one button: the text summary, its image and the month recap. */
function ShareMenu({ scope, text, recap, freshness, children }: { scope: string; text: () => string; recap: MonthRecapScope; freshness: AccountFreshness[]; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [recapOpen, setRecapOpen] = useState(false);
  const [copied, setResult] = useState<{ scope: string; copied: boolean; text: string } | null>(null);
  // Figures that changed since the copy are no longer the ones on screen.
  const result = copied?.scope === scope ? copied : null;
  const trigger = useRef<HTMLButtonElement>(null);
  const invitation = useRecapInvitation(freshness);

  async function copy() {
    setOpen(false);
    const value = text();
    // Xoá trước để bấm lại cùng kết quả vẫn được trình đọc màn hình đọc lại.
    setResult(null);
    setResult({ scope, copied: await copyText(value, trigger.current!), text: value });
  }

  // The command palette's copy action sends this event to the button.
  useEffect(() => {
    const button = trigger.current;
    const onCopy = () => void copy();
    button?.addEventListener("copy-summary", onCopy);
    return () => button?.removeEventListener("copy-summary", onCopy);
  });

  // The dialog has no trigger of its own, so closing it would leave the keyboard on the page body.
  const wasRecapOpen = useRef(false);
  useEffect(() => {
    if (wasRecapOpen.current && !recapOpen) trigger.current?.focus();
    wasRecapOpen.current = recapOpen;
  }, [recapOpen]);

  return (
    <div className={styles.copySummary}>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger asChild>
          <Button ref={trigger} type="button" data-command="copy-summary" leading={<Share2 size={16} aria-hidden="true" />} trailing={<ChevronDown size={16} aria-hidden="true" />}>
            Chia sẻ
            {invitation.invited ? <><span className={styles.inviteDot} aria-hidden="true" /><span className="sr-only">, có bản tổng kết mới</span></> : null}
          </Button>
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className={styles.shareMenu} data-motion="pop" aria-label="Chia sẻ" align="end" sideOffset={6} collisionPadding={12}>
            <Button type="button" leading={<Copy size={16} aria-hidden="true" />} onClick={() => void copy()}>Sao chép tóm tắt</Button>
            {children}
            {/* The menu closes first: a dialog inside it would go away with it, on the first focus elsewhere. */}
            <MonthRecapEntry invitation={invitation} onOpen={() => { setOpen(false); setRecapOpen(true); }} />
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {recapOpen ? <MonthRecapDialog {...recap} lastMonth={previousMonth()} openYear={invitation.year !== null} onClose={() => { setRecapOpen(false); invitation.markSeen(); }} /> : null}
      <span className={styles.copyStatus} role="status" data-tone={result?.copied === false ? "danger" : "success"}>
        {result == null ? "" : result.copied ? "Đã sao chép, dán vào Zalo để gửi." : "Không tự sao chép được. Hãy chọn đoạn dưới đây rồi sao chép."}
      </span>
      {result?.copied === false ? (
        <textarea
          className={styles.copyFallback}
          readOnly
          rows={result.text.split("\n").length}
          value={result.text}
          aria-label="Nội dung tóm tắt để tự sao chép"
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </div>
  );
}

function PulseMetric({ label, value, delta, tone = "neutral", primary = false, help }: { label: string; value: string; delta: string; tone?: "neutral" | "success" | "warning" | "danger"; primary?: boolean; help?: KpiDefinition }) {
  return <article className={styles.metric} data-testid="dashboard-metric" data-tone={tone} data-primary={primary ? "true" : undefined}><span>{label}<KpiHelp label={label} definition={help} /></span><strong>{value}</strong><small><span className={styles.metricSignal} aria-hidden="true" />{delta}</small></article>;
}

function PaceRow({ label, value, tone = "neutral", help, note }: { label: string; value: string; tone?: "neutral" | "success" | "warning"; help?: KpiDefinition; note?: ReactNode }) {
  return <div data-tone={tone}><dt>{label}<KpiHelp label={label} definition={help} /></dt><dd>{value}{typeof note === "string" ? <small>{note}</small> : note}</dd></div>;
}

/** `value` null = nothing of the period is imported yet, which is not 0 %. Only a reached target reads 100 %. */
function ProgressRing({ value, tone }: { value: number | null; tone: string }) {
  const radius = 43;
  const circumference = 2 * Math.PI * radius;
  const offset = circumference - ((value ?? 0) / 100) * circumference;
  return (
    <div className={styles.ring} data-tone={tone}>
      <svg viewBox="0 0 100 100" aria-hidden="true">
        <circle className={styles.ringTrack} cx="50" cy="50" r={radius} />
        <circle className={styles.ringValue} cx="50" cy="50" r={radius} strokeDasharray={circumference} strokeDashoffset={offset} />
      </svg>
      <strong>{value == null ? "—" : ringPercent(value)}</strong>
    </div>
  );
}

/** Its own component: the sample countdown ticks every minute, and only this list should redraw for it. */
function ActionCenter({ analytics, history, filters, directory, behind, slowPacePerDay, style }: { analytics: AnalyticsResponse; history: ImportHistoryRow[]; filters: UrlFilters; directory: AccountDirectory; behind: boolean; slowPacePerDay: number | null; style: CSSProperties }) {
  const alerts = buildAlerts(analytics, history, filters, directory, behind, slowPacePerDay);
  // Behind, with the card above saying so: nothing else to list, and no "all clear" either.
  const nothingElse = !alerts.length;
  const allClear = !behind && alerts.length === 1 && alerts[0].tone === "success";
  return (
    <section className={clsx(styles.surface, styles.actionCenter)} data-quiet={allClear || nothingElse ? "true" : undefined} style={style} data-widget-id="action_alerts" aria-labelledby="action-center-title">
      <div className={styles.panelHeading}>
        <div><p className={styles.sectionLabel}>Trung tâm hành động</p><h2 id="action-center-title">{allClear ? "Dữ liệu không có cảnh báo" : nothingElse ? "Không có cảnh báo khác" : "Việc cần xử lý tiếp theo"}</h2></div>
        {nothingElse ? null : <span className={styles.alertCount}>{allClear ? "Đã kiểm tra" : `${alerts.length} tín hiệu`}</span>}
      </div>
      <ol className={styles.alertList}>
        {alerts.map((alert) => (
          <li className={styles.alertRow} data-tone={alert.tone} key={alert.title}>
            <span className={styles.alertSignal} aria-hidden="true" />
            <div><strong>{alert.title}</strong><p>{alert.copy}</p></div>
            <Link className={styles.link} href={alert.href}>{alert.action}</Link>
          </li>
        ))}
      </ol>
    </section>
  );
}
/** Rejected rows on the newest import day of each account: clean files on a later day settle an older rejection. */
function freshRejections(history: ImportHistoryRow[]): number {
  const newestDay = new Map<string, string>();
  const day = (row: ImportHistoryRow) => vietnamToday(Date.parse(row.created_at));
  for (const row of history) if (day(row) > (newestDay.get(row.account) ?? "")) newestDay.set(row.account, day(row));
  return history.reduce((total, row) => total + (day(row) === newestDay.get(row.account) ? row.rejected : 0), 0);
}

const scopedHref = (path: string, filters: UrlFilters, tab?: string) =>
  `${path}${queryString({ month: filters.month, start: filters.start, end: filters.end, account: filters.accounts, status: filters.statuses, tab })}`;

function buildAlerts(analytics: AnalyticsResponse, history: ImportHistoryRow[], filters: UrlFilters, directory: AccountDirectory, behind: boolean, slowPacePerDay: number | null): ActionAlert[] {
  const alerts: ActionAlert[] = [];
  if (slowPacePerDay != null) {
    alerts.push({ tone: "warning", title: "Nhịp mục tiêu đang chậm", copy: `Cần ${formatMoney(slowPacePerDay)} mỗi ngày trong ${analytics.target?.remaining_days} ngày còn lại.`, href: scopedHref("/targets", filters), action: "Mở trang Mục tiêu" });
  }
  const quality = analytics.data_quality;
  const unknownHref = `/orders${queryString({ month: filters.month, start: filters.start, end: filters.end, account: filters.accounts, status: "unknown" })}`;
  const rejected = freshRejections(history);
  if (quality.unknown_status_rows > 0) alerts.push({ tone: "danger", title: "Có trạng thái chưa xác định", copy: `${integer.format(quality.unknown_status_rows)} dòng cần kiểm tra vì hệ thống chưa nhận diện được trạng thái đơn này.`, href: unknownHref, action: "Xem đơn" });
  if (rejected > 0) alerts.push({ tone: "danger", title: "Lần nhập có dòng bị từ chối", copy: `${integer.format(rejected)} dòng trong lần nhập gần đây chưa đi vào báo cáo.`, href: "/imports", action: "Xem kết quả" });
  const refused = analytics.refused_product;
  if (refused) {
    const returned = refused.refunded ? `, trong đó ${integer.format(refused.refunded)} dòng hoàn hết` : "";
    const waiting = refused.pending ? ` Còn ${integer.format(refused.pending)} dòng đang chờ quyết toán.` : "";
    const atStake = refused.lost_commission ? ` Hoa hồng ước tính của các dòng mất là ${formatMoney(refused.lost_commission)}.` : "";
    alerts.push({ tone: "warning", title: "Một sản phẩm mất nhiều đơn", copy: `${refused.label}: mất ${integer.format(refused.lost)}/${integer.format(refused.decided)} dòng đã chốt (${percent(refused.lost / refused.decided)}, mức chung ${percent(refused.overall_rate)}) vì không đủ điều kiện hoặc hoàn hết${returned}.${waiting}${atStake} Xem lại sản phẩm trước khi quay thêm video.`, href: rowOrdersHref({ ...filters, statuses: DECIDED_STATUSES }, { product_id: refused.id }), action: "Xem các dòng đã chốt" });
  }
  const cut = analytics.rate_cut;
  if (cut) {
    const kind = cut.order_type ? ` (loại đơn: ${cut.order_type})` : "";
    const where = filters.accounts.length === 1 ? "" : ` ở ${directory.label(cut.account)}`;
    // The drop can be older than the period: the link shows every order it was counted on.
    const start = filters.start && filters.start > cut.since ? cut.since : filters.start;
    alerts.push({ tone: "warning", title: "Tỷ lệ hoa hồng của một sản phẩm giảm", copy: `${cut.label}${where}: từ ${percent(cut.old_rate)} xuống ${percent(cut.new_rate)}, tính trên ${integer.format(cut.orders)} đơn từ ngày ${formatDay(cut.since)}${kind}. Shop có thể đã đổi mức, hết thưởng hoặc đang chạy voucher. Hỏi shop trước khi quay thêm video.`, href: rowOrdersHref({ ...filters, start }, { account: cut.account, product_id: cut.id }), action: "Xem đơn của sản phẩm" });
  }
  if (analytics.settlement.pending_lines > 0) alerts.push({ tone: "info", title: "Dòng tiền đang chờ quyết toán", copy: `${integer.format(analytics.settlement.pending_lines)} dòng đang chờ TikTok xác nhận.`, href: scopedHref("/analytics", filters, "settlement"), action: "Mở đối soát" });
  // Good news goes last: the cut to four then never drops a warning for it.
  const rise = analytics.rate_rise;
  // Two commission types of one order type can move apart; the text cannot tell them apart, so the warning stands alone.
  if (rise && !(cut && cut.id === rise.id && cut.account === rise.account && cut.order_type === rise.order_type)) {
    const kind = rise.order_type ? ` (loại đơn: ${rise.order_type})` : "";
    const where = filters.accounts.length === 1 ? "" : ` ở ${directory.label(rise.account)}`;
    const start = filters.start && filters.start > rise.since ? rise.since : filters.start;
    alerts.push({ tone: "success", title: "Tỷ lệ hoa hồng của một sản phẩm tăng", copy: `${rise.label}${where}: từ ${percent(rise.old_rate)} lên ${percent(rise.new_rate)}, tính trên ${integer.format(rise.orders)} đơn từ ngày ${formatDay(rise.since)}${kind}. Có thể shop đang chạy đợt thưởng hoặc voucher vừa hết: hỏi shop mức này áp dụng đến khi nào trước khi quay thêm video.`, href: rowOrdersHref({ ...filters, start }, { account: rise.account, product_id: rise.id }), action: "Xem đơn của sản phẩm" });
  }
  if (!alerts.length && !behind) alerts.push({ tone: "success", title: "Không có cảnh báo ưu tiên", copy: "Dữ liệu hiện tại không có gì cần xử lý.", href: scopedHref("/analytics", filters), action: "Xem phân tích" });
  return alerts.slice(0, 4);
}

function QualityList({ analytics, filters }: { analytics: AnalyticsResponse; filters: UrlFilters }) {
  const quality = analytics.data_quality;
  const unknownHref = `/orders${queryString({ month: filters.month, start: filters.start, end: filters.end, account: filters.accounts, status: "unknown" })}`;
  const rows = [
    { label: "Trạng thái chưa xác định", value: quality.unknown_status_rows, href: unknownHref },
    { label: "Tiền tệ khác VND", value: quality.non_vnd_rows },
    { label: "Đã quyết toán nhưng thiếu ngày", value: quality.settled_missing_settlement_rows },
    { label: "Dòng bị từ chối từ trước đến nay", value: quality.import_rejected, href: "/imports" },
  ];
  return <ul className={styles.qualityList}>{rows.map((row) => <li key={row.label}><span>{row.label}</span>{row.href ? <Link href={row.href}>{integer.format(row.value)}</Link> : <strong>{integer.format(row.value)}</strong>}</li>)}</ul>;
}

function AccountFreshnessList({ rows, coverage, directory }: { rows: AccountFreshness[]; coverage: RangeCoverage[] | null; directory: AccountDirectory }) {
  if (!rows.length) return null;
  // The API lists only accounts that imported a file; a never-imported one keeps its own badge.
  const gapsByAccount = new Map((coverage ?? []).filter((item) => item.not_imported.length).map((item) => [item.account, item.not_imported]));
  return (
    <section className={styles.freshnessBlock} aria-labelledby="account-freshness-title">
      <h3 id="account-freshness-title" className={styles.sectionLabel}>Lần nhập theo tài khoản</h3>
      <ul className={styles.freshnessList}>
        {rows.map((row) => {
          const state = freshnessState(row);
          const gaps = gapsByAccount.get(row.account);
          return (
            <li key={row.account} data-testid="account-freshness" data-state={state} data-range={gaps ? "not_fully_imported" : undefined}>
              <AccountIdentity directory={directory} code={row.account} />
              <span className={styles.freshnessFacts}>
                {row.last_import_at ? (
                  <span>
                    <time dateTime={row.last_import_at} title={formatDateTime(row.last_import_at)}>{formatRelativeTime(row.last_import_at)}</time>
                    <small>Đơn mới nhất {formatDay(row.latest_order_date)}</small>
                    {gaps ? <small>{`Chưa nhập ${importGapsText(gaps)}`}</small> : null}
                  </span>
                ) : null}
                {gaps ? <Badge tone="warning">Chưa nhập đủ kỳ này</Badge> : null}
                {state === "stale" ? <Badge tone="warning">Lâu chưa nhập</Badge> : null}
                {state === "never" ? <Badge className={styles.neverBadge}>Chưa nhập</Badge> : null}
              </span>
            </li>
          );
        })}
      </ul>
      {gapsByAccount.size ? <p className={styles.trendNote}>{`Khoảng chưa nhập ${COVERAGE_ESTIMATE}.`}</p> : null}
    </section>
  );
}

function TrendBody({ analytics, periodHref, directory, series, onSeriesChange, analyticsHref, writable }: { analytics: AnalyticsResponse; periodHref: (period: string) => string; directory: AccountDirectory; series: TrendSeriesKey; onSeriesChange: (key: TrendSeriesKey) => void; analyticsHref: string; writable: boolean }) {
  const state = trendWindowState(analytics.trend);
  const neverImported = (analytics.coverage?.never_imported ?? []).map(directory.label).join(", ");
  return (
    <>
      {state === "plottable" ? <CommissionTrendChart rows={analytics.trend} totals={analytics.summary} periodHref={periodHref} seriesKey={series} onSeriesChange={onSeriesChange} previousRest={analytics.previous_rest} writable={writable} /> : state === "window_empty" ? (
        // The table here is for screen readers and holds only the last days, so the earlier ones open in analytics.
        <p className={styles.empty}>{`${WINDOW_EMPTY_LEAD}; `}<Link className={styles.link} href={analyticsHref}>xem các ngày trước ở trang Phân tích</Link></p>
      ) : <p className={styles.empty}>{TREND_EMPTY_MESSAGE[state]}</p>}
      {hasCoverageGaps(analytics.trend) ? <p className={styles.trendNote}>{`Ngày trống là ngày chưa nhập tệp (${COVERAGE_ESTIMATE}).`}</p> : null}
      {neverImported ? <p className={styles.trendNote}>{`Chưa từng nhập: ${neverImported}`}</p> : null}
      <TrendFallback rows={analytics.trend.slice(-7)} periodHref={periodHref} label={directory.label} seriesKey={series} />
    </>
  );
}

function TrendFallback({ rows, periodHref, label, seriesKey }: { seriesKey: TrendSeriesKey; rows: AnalyticsResponse["trend"]; periodHref: (period: string) => string; label: (account: string) => string }) {
  const target = hasDailyTarget(rows);
  // The chart draws one figure, so the column holds the same one.
  const previous = hasPreviousDay(rows) ? TREND_SERIES.find((item) => item.key === seriesKey) : undefined;
  // tabIndex -1: the table is visually clipped, so its links must not become invisible tab stops.
  // A not-imported day has no orders to open, so it gets no link.
  return <div className={styles.srTable}><table><caption>{`Dữ liệu xu hướng bảy kỳ gần nhất; độ phủ dữ liệu ${COVERAGE_ESTIMATE}`}</caption><thead><tr><th>Kỳ</th><th>Dữ liệu</th><th>Đơn</th><th>GMV thực tế</th><th>Hoa hồng</th>{previous ? <th>{`${previous.label} kỳ trước`}</th> : null}{target ? <><th>Mục tiêu ngày</th><th>Kết quả</th></> : null}<th>Đã nhận</th></tr></thead><tbody>{rows.map((row) => <tr key={row.period}><td>{row.coverage === "not_imported" ? formatDay(row.period) : <Link href={periodHref(row.period)} tabIndex={-1}>{`Xem đơn của kỳ ${formatDay(row.period)}`}</Link>}</td><td>{coverageText(row, label)}</td><td>{row.orders == null ? "—" : integer.format(row.orders)}</td><td>{formatMoney(row.actual_gmv)}</td><td>{formatMoney(row.actual_commission)}</td>{previous ? <td>{previousText(row, previous)}</td> : null}{target ? <><td>{formatMoney(row.daily_target)}</td><td>{targetResultText(row)}</td></> : null}<td>{formatMoney(row.final_received)}</td></tr>)}</tbody></table></div>;
}

function AccountComparison({ rows, kpi, filters, directory }: { rows: OverviewRow[]; kpi: MonthlyKpiRow[]; filters: UrlFilters; directory: AccountDirectory }) {
  const kpiMap = new Map(kpi.map((row) => [row.account, row]));
  const account = (code: string) => <RowLink href={rowOrdersHref(filters, { account: code })} label={`Xem đơn của ${directory.get(code).accessibleName}`}><AccountIdentity directory={directory} code={code} /></RowLink>;
  return (
    <section className={styles.accountComparison} id="accounts">
      <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Hiệu suất tài khoản</p><h2>Hiệu suất chi tiết</h2></div><Link className={styles.link} href="/accounts">Quản lý tài khoản</Link></div>
      {rows.length ? <>
        <div className={clsx(styles.tableWrap, styles.desktopTable)} role="region" aria-label="Bảng hiệu suất tài khoản" tabIndex={0}><table><thead><tr><th>Tài khoản</th><th>Đơn</th><th>GMV thực tế</th><th>Hoa hồng</th><th>Mục tiêu</th><th>Đã đạt</th></tr></thead><tbody>{rows.map((row) => { const achievement = kpiMap.get(row.account)?.target_achievement; return <tr key={row.account}><td className={rowLinkHost}>{account(row.account)}</td><td>{integer.format(row.orders)}</td><td>{formatMoney(row.actual_gmv)}</td><td>{formatMoney(row.actual_commission)}</td><td>{formatMoney(kpiMap.get(row.account)?.monthly_target)}</td><td><span className={styles.toneText} data-tone={achievementTone(achievement)}>{targetPercent(achievement)}</span></td></tr>; })}</tbody></table></div>
        <div className={styles.mobileAccountList}>{rows.map((row) => <article className={clsx(styles.mobileAccountCard, rowLinkHost)} key={row.account}><div>{account(row.account)}<span>{integer.format(row.orders)} đơn</span></div><dl><div><dt>GMV thực tế</dt><dd>{formatMoney(row.actual_gmv)}</dd></div><div><dt>Hoa hồng</dt><dd>{formatMoney(row.actual_commission)}</dd></div><div><dt>Đạt mục tiêu</dt><dd>{targetPercent(kpiMap.get(row.account)?.target_achievement)}</dd></div></dl></article>)}</div>
      </> : <p className={styles.empty}>Chưa có dữ liệu tài khoản trong bộ lọc.</p>}
    </section>
  );
}

function deltaMoney(value: number) { return `${value >= 0 ? "+" : "−"}${formatMoney(Math.abs(value))} so kỳ trước`; }
function deltaCount(value: number) { return `${value >= 0 ? "+" : "−"}${integer.format(Math.abs(value))} đơn so kỳ trước`; }
function agingLabel(rows: AnalyticsResponse["settlement"]["pending_aging"]) { const open = rows.filter((row) => row.count > 0); return open.length ? open.map((row) => `${agingBucketLabel(row.bucket)}: ${integer.format(row.count)}`).join(" · ") : "Không có tồn đọng"; }
function qualitySummary(analytics: AnalyticsResponse, importAttention: number) {
  const issues = qualityIssueCount(analytics.data_quality);
  const parts = [
    issues ? `${integer.format(issues)} điểm cần kiểm tra` : "",
    importAttention ? `${integer.format(importAttention)} tài khoản cần nhập mới` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "Không có cảnh báo";
}
