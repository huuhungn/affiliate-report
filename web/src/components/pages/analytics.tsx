"use client";

import dynamic from "next/dynamic";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import clsx from "clsx";
import { useDeferredValue, useEffect, useRef, useState, type ReactNode } from "react";
import { Tabs } from "radix-ui";
import { AnalyticsBreakdownRow, AnalyticsDimensionRow, AnalyticsResponse, CurrentUser, loadAnalytics, loadOrderHours, periodOrdersHref, rowOrdersHref, type KpiDefinition, type OrderHoursCell, type OrderHoursResponse } from "@/lib/api";
import { KpiHelp } from "@/components/kpi-help";
import { UrlFilters } from "@/components/filters";
import { LoadError, Skeleton, StateCard, StatusBadge, canWrite } from "@/components/ui";
import { SegmentedControl } from "@/components/ui-system";
import { useApi } from "@/lib/use-api";
import { useNarrowViewport } from "@/lib/use-media-query";
import { qualityIssueCount, qualityIssues, rejectedAllTime } from "@/lib/data-quality";
import { agingBucketLabel, formatDateTime, formatDay, formatMoney, receivedGapText, integer, percent, statusLabel, vietnamToday } from "@/lib/format";
import { HEAT_STEPS, WEEKDAYS, WEEKDAYS_SHORT, heatLevel, hourRange, moneyInUnit, moneyUnit, peakCells, type OrderHoursMetric } from "@/lib/order-hours";
import { COVERAGE_ESTIMATE, TREND_EMPTY_MESSAGE, TREND_SERIES, comparisonNote, coverageText, hasCoverageGaps, hasDailyTarget, hasPreviousDay, previousText, targetResultText, trendWindowState, type TrendSeriesKey } from "@/lib/trend";
import { CashByMonth } from "@/components/cash-by-month";
import { MoversPanel } from "@/components/movers-panel";
import { ProductSheet } from "@/components/product-sheet";
import { VideoLifePanel } from "@/components/video-life-panel";
import { LiveSessionsPanel } from "@/components/live-sessions-panel";
import { amountsHidden } from "@/lib/hide-amounts";
import { AccountContribution } from "@/components/account-contribution";
import { AccountIdentity } from "@/components/account-identity";
import { RowLink, rowLinkHost } from "@/components/row-link";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "./analytics.module.css";
import { LiveReminderControl } from "./live-reminder";

const CommissionTrendChart = dynamic(
  () => import("@/components/commerce-intelligence-charts").then((module) => module.CommissionTrendChart),
  { ssr: false, loading: () => <div className={styles.chartLoading} role="status" aria-label="Đang dựng biểu đồ" /> },
);
const StatusMixChart = dynamic(
  () => import("@/components/commerce-intelligence-charts").then((module) => module.StatusMixChart),
  { ssr: false, loading: () => <div className={styles.chartLoading} role="status" aria-label="Đang dựng biểu đồ" /> },
);

const TABS = ["finance", "accounts", "commerce", "hours", "settlement", "quality"];

export function AnalyticsPage({ user, filters, directory, kpiDefinitions = {} }: { user: CurrentUser; filters: UrlFilters; directory: AccountDirectory; kpiDefinitions?: Record<string, KpiDefinition> }) {
  const compact = useNarrowViewport();
  // Held here and not in the tabs: changing a filter shows the skeleton, which unmounts them.
  const linkedTab = useSearchParams().get("tab") ?? "";
  const [tab, setTab] = useState(TABS.includes(linkedTab) ? linkedTab : TABS[0]);
  // The tab answers the press at once; its charts mount in the render after that.
  const panel = useDeferredValue(tab);
  const scopeKey = JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end]);
  const [product, setProduct] = useState<{ row: AnalyticsDimensionRow; scopeKey: string } | null>(null);
  // Back or Forward changes the report under an open product: its row may be gone.
  if (product && product.scopeKey !== scopeKey) setProduct(null);
  const productLink = useRef<HTMLElement>(null);
  const [trendSeries, setTrendSeries] = useState<TrendSeriesKey>(TREND_SERIES[0].key);
  const { data, error, loading, retry } = useApi<AnalyticsResponse>(
    `analytics-v2:${JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end])}`,
    () => loadAnalytics({ accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end }),
    "Không thể tải dữ liệu phân tích.",
  );
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading) return <Skeleton rows={4} tall label="Đang tải Phân tích" />;
  if (!data) return <StateCard text="Chưa có dữ liệu phân tích." />;

  const noComparison = comparisonNote(data.previous_period, data.viewed_gap);
  const previous = noComparison ? undefined : data.previous_period?.summary;
  const commissionDelta = previous ? data.summary.actual_commission - previous.actual_commission : null;
  const soVanDe = qualityIssueCount(data.data_quality);
  const periodHref = (period: string) => periodOrdersHref(period, data.filters.group_by, { accounts: filters.accounts, statuses: filters.statuses }, data.filters);
  const trendState = trendWindowState(data.trend);
  const neverImported = (data.coverage?.never_imported ?? []).map(directory.label).join(", ");
  // Product and shop rows open their orders by exact id, so a longer name containing this one or a
  // product named after this shop stays out of the list.
  // "unknown" is reports._dimension's placeholder for a missing id, which no order filter can match.
  // Content rows get no link: the orders list has no content_id filter.
  const idHref = (key: "product_id" | "shop_id") => (row: AnalyticsDimensionRow) => (row.id === "unknown" ? undefined : rowOrdersHref(filters, { [key]: row.id }));

  const productHref = idHref("product_id");
  const incomplete = (data.data_quality.range_coverage ?? []).filter((row) => row.not_imported.length).map((row) => directory.label(row.account));

  return (
    <div className={styles.page}>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      <section className={styles.summary} aria-labelledby="analytics-summary-title">
        <div className={styles.summaryHeading}>
          <div>
            <p className={styles.sectionLabel}>Tóm tắt phân tích</p>
            <h2 id="analytics-summary-title">Kết quả và độ tin cậy</h2>
          </div>
          <span className={styles.freshness}>
            <span className={styles.freshnessDot} aria-hidden="true" />
            <span>Dữ liệu cập nhật</span>
            <strong>{formatDateTime(data.data_quality.latest_import_at)}</strong>
          </span>
        </div>
        <div className={styles.metricRail}>
          <InsightMetric primary signal label="Hoa hồng thực tế" help={kpiDefinitions.actual_commission} value={formatMoney(data.summary.actual_commission)} note={commissionDelta == null ? noComparison! : `${commissionDelta >= 0 ? "+" : "−"}${formatMoney(Math.abs(commissionDelta))} so kỳ trước`} tone={commissionDelta == null ? "neutral" : commissionDelta < 0 ? "danger" : "success"} />
          <InsightMetric signal label="Tỷ lệ hoa hồng" help={kpiDefinitions.effective_commission_rate} value={percent(data.summary.effective_commission_rate)} note={`${integer.format(data.summary.orders)} đơn trong phạm vi`} />
          <InsightMetric signal label="Đã nhận cuối cùng" help={kpiDefinitions.final_received} value={formatMoney(data.summary.final_received)} note={receivedGapText(data.summary.final_received_variance)} />
          <InsightMetric signal label="Chất lượng dữ liệu" value={soVanDe ? `${integer.format(soVanDe)} vấn đề` : "Sạch"} note={soVanDe ? "Có dòng cần kiểm tra" : "Không có ngoại lệ trong phạm vi"} tone={soVanDe ? "warning" : "success"} />
        </div>
      </section>

      <Tabs.Root className={styles.tabs} value={tab} onValueChange={setTab}>
        <Tabs.List className={styles.tabList} aria-label="Nhóm phân tích" onPointerDown={(event) => { event.currentTarget.dataset.pointer = ""; }} onKeyDown={(event) => { delete event.currentTarget.dataset.pointer; }} onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) delete event.currentTarget.dataset.pointer; }}>
          <Tabs.Trigger value="finance">Tài chính</Tabs.Trigger>
          <Tabs.Trigger value="accounts">Tài khoản</Tabs.Trigger>
          <Tabs.Trigger value="commerce">Sản phẩm & nội dung</Tabs.Trigger>
          <Tabs.Trigger value="hours">Giờ đặt</Tabs.Trigger>
          <Tabs.Trigger value="settlement">Đối soát</Tabs.Trigger>
          <Tabs.Trigger value="quality">Chất lượng dữ liệu</Tabs.Trigger>
        </Tabs.List>

        <Tabs.Content value="finance" className={styles.tabPanel}>
          {panel === "finance" ? <>
            <section className={styles.surface}>
              <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Đà tài chính</p><h2>Hoa hồng và dòng tiền theo thời gian</h2></div><span className={styles.cadence}>{data.filters.group_by === "day" ? "Theo ngày" : data.filters.group_by === "week" ? "Theo tuần" : "Theo tháng"}</span></div>
              <p className={styles.interpretation}>{trendInterpretation(data.trend)}</p>
              {hasCoverageGaps(data.trend) ? <p className={styles.interpretation}>{`Ngày trống là ngày chưa nhập tệp (${COVERAGE_ESTIMATE}).`}</p> : null}
              {neverImported ? <p className={styles.interpretation}>{`Chưa từng nhập: ${neverImported}`}</p> : null}
              <ChartEvidence compact={compact} summary="Mở biểu đồ và bảng dữ liệu theo thời gian">
                {trendState === "plottable" ? <CommissionTrendChart rows={data.trend} totals={data.summary} periodHref={periodHref} seriesKey={trendSeries} onSeriesChange={setTrendSeries} previousRest={data.previous_rest} writable={canWrite(user)} /> : <p className={styles.empty}>{TREND_EMPTY_MESSAGE[trendState]}</p>}
                <ChartDataTable rows={data.trend} periodHref={periodHref} label={directory.label} seriesKey={trendSeries} />
              </ChartEvidence>
            </section>
            <div className={styles.split}>
              <section className={styles.surface}>
                <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Phễu đơn hàng</p><h2>Quy mô theo trạng thái</h2></div></div>
                <p className={styles.interpretation}>{breakdownInterpretation(data.status_breakdown, "status", directory)}</p>
                <ChartEvidence compact={compact} summary="Mở biểu đồ quy mô theo trạng thái">
                  {data.status_breakdown.length ? <StatusMixChart rows={data.status_breakdown} /> : <p className={styles.empty}>Chưa có dữ liệu trạng thái.</p>}
                </ChartEvidence>
              </section>
              <BreakdownList rows={data.status_breakdown} mode="status" filters={filters} totalOrders={data.summary.orders} />
            </div>
          </> : null}
        </Tabs.Content>

        <Tabs.Content value="accounts" className={styles.tabPanel}>
          {panel === "accounts" ? <>
            <div className={styles.split}>
              <section className={styles.surface}>
                <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Đóng góp</p><h2>Tài khoản tạo ra hoa hồng</h2></div><Link className={styles.link} href="/accounts">Quản lý tài khoản</Link></div>
                <p className={styles.interpretation}>{breakdownInterpretation(data.account_breakdown, "account", directory)}</p>
                <ChartEvidence compact={compact} summary="Mở biểu đồ đóng góp theo tài khoản">
                  {data.account_breakdown.length ? <AccountContribution rows={data.account_breakdown} directory={directory} /> : <p className={styles.empty}>Chưa có dữ liệu tài khoản.</p>}
                </ChartEvidence>
              </section>
              <BreakdownList rows={data.account_breakdown} mode="account" filters={filters} directory={directory} />
            </div>
            <BreakdownTable rows={data.account_breakdown} mode="account" filters={filters} directory={directory} />
          </> : null}
        </Tabs.Content>

        <Tabs.Content value="commerce" className={styles.tabPanel}>
          {panel === "commerce" ? <>
            <section className={styles.surface}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>So với kỳ trước</p><h2>Tăng, giảm và mới</h2></div></div><MoversPanel filters={filters} period={data.previous_period} viewed={data.viewed_gap} incomplete={incomplete} /></section>
            <DimensionLeaderboard title="Sản phẩm dẫn đầu" eyebrow="Hiệu suất sản phẩm" rows={data.products} total={data.summary.actual_commission} orderHref={productHref} onOpen={(row, link) => { productLink.current = link; setProduct({ row, scopeKey }); }} />
            {product ? <ProductSheet product={product.row} filters={filters} data={data} incomplete={incomplete} directory={directory} ordersHref={productHref(product.row)!} restoreFocusRef={productLink} onClose={() => setProduct(null)} /> : null}
            <DimensionLeaderboard title="Cửa hàng tạo doanh thu" eyebrow="Đóng góp cửa hàng" rows={data.shops} total={data.summary.actual_commission} orderHref={idHref("shop_id")} />
            {/* Nội dung nhận diện bằng ID 19 chữ số, không có tên. Chữ đều giúp đọc và đối chiếu
                được; title cho phép xem đủ khi ô bị cắt; labelPrefix + footnote nói rõ đó là MÃ,
                không phải chọn nhầm hiển thị lỗi, và chỉ người dùng tra được ở đâu. */}
            <DimensionLeaderboard
              title="Nội dung chuyển đổi"
              eyebrow="Hiệu suất nội dung"
              rows={data.content}
              total={data.summary.actual_commission}
              mono
              labelPrefix="Mã nội dung: "
              meta={contentMeta}
              footnote="TikTok chưa cung cấp tên nội dung, chỉ có mã. Ngày đăng giúp nhận ra video; cần chắc chắn thì tra mã trong Trung tâm nhà bán TikTok."
            />
            <section className={styles.surface}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Hoa hồng theo tuổi video</p><h2>Vòng đời video</h2></div></div><VideoLifePanel filters={filters} directory={directory} /></section>
            <LiveSessionsPanel filters={filters} directory={directory} />
          </> : null}
        </Tabs.Content>

        {/* Radix mounts only the open tab, so the hour grid is fetched when this tab is shown. */}
        <Tabs.Content value="hours" className={styles.tabPanel}>
          {panel === "hours" ? <>
            <OrderHoursStudio filters={filters} directory={directory} compact={compact} />
          </> : null}
        </Tabs.Content>

        <Tabs.Content value="settlement" className={styles.tabPanel}>
          {panel === "settlement" ? <>
            <SettlementStudio data={data} accounts={filters.accounts} />
          </> : null}
        </Tabs.Content>

        <Tabs.Content value="quality" className={styles.tabPanel}>
          {panel === "quality" ? <>
            <QualityStudio data={data} />
          </> : null}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}

function InsightMetric({ label, value, note, tone = "neutral", primary = false, signal = false, help }: { label: string; value: string; note: string; tone?: "neutral" | "success" | "warning" | "danger"; primary?: boolean; signal?: boolean; help?: KpiDefinition }) {
  return <article className={styles.metric} data-tone={tone} data-primary={primary ? "true" : undefined}><span>{label}<KpiHelp label={label} definition={help} /></span><strong>{value}</strong><small>{signal ? <span className={styles.metricSignal} aria-hidden="true" /> : null}{note}</small></article>;
}

function breakdownOrdersHref(filters: UrlFilters, row: AnalyticsBreakdownRow, mode: "status" | "account") {
  const value = row[mode];
  return value ? rowOrdersHref(filters, { [mode]: value }) : undefined;
}

function breakdownLinkLabel(mode: "status" | "account", label: string) {
  return mode === "status" ? `Xem đơn ${label.toLowerCase()}` : `Xem đơn của ${label}`;
}

// Statuses are compared by orders: an ineligible order has no actual commission, so a commission share would call it 0 %.
function BreakdownList({ rows, mode, filters, directory, totalOrders = 0 }: { rows: AnalyticsBreakdownRow[]; mode: "status" | "account"; filters: UrlFilters; directory?: AccountDirectory; totalOrders?: number }) {
  return (
    <section className={styles.surface}>
      <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Phân bổ</p><h2>{mode === "status" ? "Tín hiệu cần chú ý" : "Tỷ trọng tài khoản"}</h2></div><span className={styles.cadence}>{mode === "status" ? "% trên số đơn" : "% trên hoa hồng"}</span></div>
      <ol className={styles.rankList}>
        {rows.slice(0, 6).map((row, index) => {
          const label = mode === "status" ? statusLabel(row.status) : directory?.label(row.account) ?? row.account ?? "Chưa xác định";
          const share = mode === "status" ? (totalOrders ? row.orders / totalOrders : 0) : row.commission_share ?? 0;
          const sharePercent = Math.max(0, Math.min(share * 100, 100));
          return <li key={`${mode}-${label}`} className={rowLinkHost}><span className={styles.rankIndex}>{String(index + 1).padStart(2, "0")}</span><div><strong><RowLink href={breakdownOrdersHref(filters, row, mode)} label={breakdownLinkLabel(mode, label)}>{label}</RowLink></strong><small>{integer.format(row.orders)} đơn · {formatMoney(mode === "status" ? row.initial_commission : row.actual_commission)}</small><div className={styles.shareTrack} role="progressbar" aria-label={`${label}: ${mode === "status" ? "tỷ lệ trên số đơn" : "tỷ trọng hoa hồng"}`} aria-valuemin={0} aria-valuemax={100} aria-valuenow={Number(sharePercent.toFixed(1))}><span style={{ width: `${sharePercent}%` }} /></div></div><b>{percent(share)}</b></li>;
        })}
      </ol>
    </section>
  );
}

function BreakdownTable({ rows, mode, filters, directory }: { rows: AnalyticsBreakdownRow[]; mode: "status" | "account"; filters: UrlFilters; directory?: AccountDirectory }) {
  return <section className={clsx(styles.surface, styles.desktopOnly)}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Chi tiết</p><h2>Bảng đóng góp</h2></div></div><div className={styles.tableWrap} role="region" aria-label="Bảng đóng góp theo tài khoản" tabIndex={0}><table><caption className="sr-only">Đóng góp theo {mode === "status" ? "trạng thái" : "tài khoản"}</caption><thead><tr><th>{mode === "status" ? "Trạng thái" : "Tài khoản"}</th><th>Đơn</th><th>GMV thực tế</th><th>Hoa hồng</th><th>Tỷ trọng</th></tr></thead><tbody>{rows.map((row) => <tr key={row[mode === "status" ? "status" : "account"] ?? "unknown"}><td className={rowLinkHost}><RowLink href={breakdownOrdersHref(filters, row, mode)} label={breakdownLinkLabel(mode, mode === "status" ? statusLabel(row.status) : directory?.get(row.account).accessibleName ?? row.account ?? "")}>{mode === "status" ? <StatusBadge status={row.status} /> : directory ? <AccountIdentity directory={directory} code={row.account} /> : row.account}</RowLink></td><td>{integer.format(row.orders)}</td><td>{formatMoney(row.actual_gmv)}</td><td>{formatMoney(row.actual_commission)}</td><td>{percent(row.commission_share)}</td></tr>)}</tbody></table></div></section>;
}

/** "Video đăng 14/10/2026"; the id of a LIVE or a shop tab tells when that was created, not when something was posted. */
function contentMeta({ content_type: type, posted_at }: AnalyticsDimensionRow) {
  return type && posted_at ? `${type} ${type.toLowerCase() === "video" ? "đăng" : "tạo"} ${formatDay(posted_at.slice(0, 10))}` : type ?? "—";
}

function DimensionLeaderboard({ title, eyebrow, rows, total, mono = false, labelPrefix, meta, footnote, orderHref, onOpen }: { title: string; eyebrow: string; rows: AnalyticsDimensionRow[]; total: number; mono?: boolean; labelPrefix?: string; /** What the row is, for rows whose label is only an id. */ meta?: (row: AnalyticsDimensionRow) => string; footnote?: string; orderHref?: (row: AnalyticsDimensionRow) => string | undefined; /** A plain press on a row; its link to the orders stays for a new tab. */ onOpen?: (row: AnalyticsDimensionRow, link: HTMLElement) => void }) {
  // Đo trên dữ liệu thật: 3 dòng đầu chiếm 56% hoa hồng ở cả sản phẩm lẫn cửa hàng. Mức tập
  // trung đó mới là điều cần thấy, chứ không phải một danh sách phẳng — nên mỗi dòng hiện
  // phần trăm đóng góp, và phần đầu bảng nói thẳng nhóm dẫn đầu chiếm bao nhiêu.
  const dan_dau = rows.slice(0, 3).reduce((con, row) => con + row.actual_commission, 0);
  const ty_trong = (giatri: number) => (total > 0 ? giatri / total : 0);
  // The rate really earned (the summary tile's rule), not the rate the shop advertises.
  const rate = (row: AnalyticsDimensionRow) => percent(row.actual_gmv > 0 ? row.actual_commission / row.actual_gmv : null);
  const label = (value: string) => (labelPrefix ? `${labelPrefix}${value}` : value);
  const link = (row: AnalyticsDimensionRow) => <RowLink href={orderHref?.(row)} label={`${onOpen ? "Xem chi tiết" : "Xem đơn của"} ${row.label}`} onOpen={onOpen && ((element) => onOpen(row, element))}>{label(row.label)}</RowLink>;
  return (
    <section className={styles.surface}>
      <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>{eyebrow}</p><h2>{title}</h2></div><span>Top {rows.length}</span></div>
      {rows.length ? <>
        {total > 0 ? <p className={styles.dimensionConcentration}>3 dòng đầu chiếm <strong>{percent(ty_trong(dan_dau))}</strong> hoa hồng trong phạm vi</p> : null}
        <ol className={styles.dimensionRanks}>{rows.slice(0, 5).map((row, index) => <li key={`${index}|${row.id}`} className={rowLinkHost}><span className={styles.rankIndex}>{String(index + 1).padStart(2, "0")}</span><div><strong className={styles.dimensionLabel} data-mono={mono ? "true" : undefined} title={row.label}>{link(row)}</strong>{meta ? <small>{meta(row)}</small> : null}<small>{integer.format(row.orders)} đơn · {integer.format(row.units_sold)} sản phẩm · Tỷ lệ hoa hồng {rate(row)}</small></div><div><b>{formatMoney(row.actual_commission)}</b><small>{percent(ty_trong(row.actual_commission))} · Huỷ {percent(row.cancellation_rate)}</small></div></li>)}</ol>
        <div className={clsx(styles.tableWrap, styles.desktopOnly)} role="region" aria-label={`Bảng ${title.toLowerCase()}`} tabIndex={0}><table><caption className="sr-only">{title}</caption><thead><tr><th>Tên</th>{meta ? <th>Loại và ngày</th> : null}<th>Đơn</th><th>SL</th><th>SL hoàn</th><th>GMV</th><th>Hoa hồng</th><th>Tỷ lệ hoa hồng</th><th>Tỷ lệ huỷ</th></tr></thead><tbody>{rows.map((row, index) => <tr key={`${index}|${row.id}`}><td className={clsx(styles.dimensionCell, rowLinkHost)} data-mono={mono ? "true" : undefined} title={row.label}>{link(row)}</td>{meta ? <td>{meta(row)}</td> : null}<td>{integer.format(row.orders)}</td><td>{integer.format(row.units_sold)}</td><td>{integer.format(row.units_refunded)}</td><td>{formatMoney(row.actual_gmv)}</td><td>{formatMoney(row.actual_commission)}</td><td>{rate(row)}</td><td>{percent(row.cancellation_rate)}</td></tr>)}</tbody></table></div>
        {footnote ? <p className={styles.footnote}>{footnote}</p> : null}
      </> : <p className={styles.empty}>Chưa có dữ liệu trong phạm vi này.</p>}
    </section>
  );
}

function SettlementStudio({ data, accounts }: { data: AnalyticsResponse; accounts: string[] }) {
  return (
    <div className={styles.settlementStudio}>
      <section className={clsx(styles.surface, styles.settlementHero)}>
        <div><p className={styles.sectionLabel}>Dòng tiền nhận về</p><h2>{formatMoney(data.summary.final_received)}</h2><p>Tiền đã nhận cuối cùng trong phạm vi đang xem.</p></div>
        <div className={styles.settlementMetrics}><InsightMetric label="Đã quyết toán" value={integer.format(data.settlement.settled_lines)} note={`Thường mất ${data.settlement.median_lag_days ?? "—"} ngày`} /><InsightMetric label="Đang chờ" value={integer.format(data.settlement.pending_lines)} note="Xem chi tiết bên dưới" tone={data.settlement.pending_lines ? "warning" : "success"} /><InsightMetric label="Chênh tiền về" value={formatMoney(data.summary.final_received_variance)} note="So với hoa hồng thực tế" tone={data.summary.final_received_variance < 0 ? "danger" : "neutral"} /></div>
      </section>
      <section className={styles.surface}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Đối chiếu sao kê</p><h2>Tiền đã nhận theo tháng</h2></div></div><CashByMonth accounts={accounts} /></section>
      <section className={styles.surface}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Tuổi khoản chờ</p><h2>Khoản chưa quyết toán theo thời gian</h2></div></div>{data.settlement.pending_aging.length ? <div className={styles.agingGrid}>{data.settlement.pending_aging.map((row) => <article key={row.bucket}><span>{agingBucketLabel(row.bucket)}</span><strong>{integer.format(row.count)}</strong><small>dòng đang chờ</small></article>)}</div> : <p className={styles.empty}>Không có khoản đang chờ trong phạm vi này.</p>}</section>
    </div>
  );
}

function QualityStudio({ data }: { data: AnalyticsResponse }) {
  const quality = data.data_quality;
  // Cùng danh sách với con số ở đầu trang, nên hai chỗ không thể lệch nhau.
  const issues = qualityIssues(quality);
  return (
    <div className={styles.qualityStudio}>
      <section className={clsx(styles.surface, styles.qualitySummary)}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Dòng dữ liệu</p><h2>Lịch sử xử lý dữ liệu</h2></div><span>Cập nhật {formatDateTime(quality.latest_import_at)}</span></div><div className={styles.qualityFlow}><InsightMetric label="Lượt nhập" value={integer.format(quality.import_batches)} note="mỗi lần nhập tệp tính 1 lượt" /><InsightMetric label="Dòng mới" value={integer.format(quality.import_inserted)} note="được thêm vào lịch sử" tone="success" /><InsightMetric label="Đã cập nhật" value={integer.format(quality.import_updated)} note="đơn đã có, cập nhật thông tin mới" /><InsightMetric label="Không thay đổi" value={integer.format(quality.import_unchanged)} note="trùng lần nhập trước, đã tự bỏ qua" /></div></section>
      <section className={styles.surface}><div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Ngoại lệ dữ liệu</p><h2>Vấn đề cần làm sạch</h2></div><Link className={styles.link} href="/imports">Mở lịch sử nhập</Link></div><div className={styles.exceptionList}>{issues.map(({ label, value, help }) => <article data-tone={value ? "warning" : "success"} key={label}><div><strong>{label}</strong><p>{help}</p></div><span>{integer.format(value)}</span></article>)}</div>
        {/* Cố ý nằm NGOÀI danh sách vấn đề: TikTok để trống ngày quyết toán cho mọi đơn chưa
            được trả tiền, nên đây là tình trạng bình thường chứ không phải dữ liệu bẩn. */}
        <p className={styles.qualityNote}>Ngoài ra có <strong>{integer.format(quality.missing_settlement_date_rows)}</strong> dòng chưa có ngày quyết toán — đơn đang chờ TikTok trả tiền, không phải lỗi dữ liệu.</p>
        <p className={styles.qualityNote}><strong>{integer.format(rejectedAllTime(quality))}</strong> dòng bị từ chối khi nhập, tính từ trước tới nay. Không xếp được vào phạm vi ngày nào vì chúng chưa bao giờ đọc được. <Link className={styles.link} href="/imports">Xem lịch sử nhập</Link></p>
      </section>
    </div>
  );
}

const HOURS = Array.from({ length: 24 }, (_, hour) => hour);
const ORDER_HOURS_METRICS: { value: OrderHoursMetric; label: string }[] = [
  { value: "orders", label: "Số đơn" },
  { value: "actual_commission", label: "Hoa hồng thực tế" },
];

function OrderHoursStudio({ filters, directory, compact }: { filters: UrlFilters; directory: AccountDirectory; compact: boolean }) {
  const [metric, setMetric] = useState<OrderHoursMetric>("orders");
  const { data, error, loading, retry } = useApi<OrderHoursResponse>(
    `order-hours:${JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end])}`,
    () => loadOrderHours({ accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end }),
    "Không thể tải giờ đặt hàng.",
  );
  const wrapRef = useRef<HTMLDivElement>(null);
  const [overflowing, setOverflowing] = useState(false);
  useEffect(() => {
    const wrap = wrapRef.current;
    const check = () => setOverflowing(Boolean(wrap && wrap.scrollWidth > wrap.clientWidth + 1));
    check();
    // A WebView older than Chrome 64 has no ResizeObserver; a window resize still re-checks there.
    const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(check);
    if (wrap && observer) [wrap, wrap.firstElementChild].forEach((element) => element && observer.observe(element));
    window.addEventListener("resize", check);
    return () => {
      observer?.disconnect();
      window.removeEventListener("resize", check);
    };
  }, [data, metric, compact]);

  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading) return <Skeleton rows={3} tall label="Đang tải giờ đặt hàng" />;
  if (!data) return <StateCard text="Chưa có dữ liệu giờ đặt hàng." />;

  const grid = WEEKDAYS.map((_, weekday) => HOURS.map((hour) => data.cells[weekday * 24 + hour]));
  const peaks = peakCells(data.cells, metric);
  const max = peaks[0]?.[metric] ?? 0;
  const unit = moneyUnit(data.cells.map((item) => item.actual_commission));
  const metricLabel = metric === "orders" ? "Số đơn" : "Hoa hồng thực tế";
  const caption = `${metricLabel} theo thứ và giờ đặt hàng`;
  const cell = (item: OrderHoursCell) => {
    const value = item[metric];
    const peak = max > 0 && value === max;
    return (
      <td key={`${item.weekday}-${item.hour}`} data-level={heatLevel(value, max)} data-peak={peak ? "true" : undefined}>
        {metric === "orders" ? integer.format(value) : <><span aria-hidden="true">{moneyInUnit(value, unit.divisor)}</span><span className="sr-only">{formatMoney(value)}</span></>}
        {peak ? <span className="sr-only"> (cao nhất)</span> : null}
      </td>
    );
  };
  const dayHeader = (weekday: number, scope: "row" | "col") => <th scope={scope} key={weekday}><span aria-hidden="true">{WEEKDAYS_SHORT[weekday]}</span><span className="sr-only">{WEEKDAYS[weekday]}</span></th>;
  const hourHeader = (hour: number, scope: "row" | "col") => <th scope={scope} key={hour}>{hour}<span className="sr-only"> giờ</span></th>;

  return (
    <section className={styles.surface} aria-labelledby="order-hours-title">
      {error ? <div className={styles.loadError}><LoadError inline message={error} onRetry={retry} /></div> : null}
      <div className={styles.panelHeading}>
        <div><p className={styles.sectionLabel}>Nhịp đặt hàng</p><h2 id="order-hours-title">Giờ khách đặt đơn trong tuần</h2></div>
        {data.orders ? (
          <SegmentedControl className={styles.metricToggle} aria-label="Chỉ số trên lưới giờ">
            {ORDER_HOURS_METRICS.map((item) => <button key={item.value} type="button" aria-pressed={metric === item.value} onClick={() => setMetric(item.value)}>{item.label}</button>)}
          </SegmentedControl>
        ) : null}
      </div>
      {data.orders ? <>
        <p className={styles.interpretation}>{orderHoursInterpretation(peaks, metric, data)}</p>
        <p className={styles.footnote}>{`Theo giờ ghi trong tệp xuất TikTok.${data.no_time.orders ? ` ${integer.format(data.no_time.orders)} đơn không có giờ đặt nên không nằm trong lưới (${formatMoney(data.no_time.actual_commission)} hoa hồng thực tế).` : ""}`}</p>
      </> : null}
      {/* Outside the condition: a reminder already set must stay removable when the filters leave no orders. */}
      <LiveReminderControl accounts={filters.accounts} cells={data.cells} directory={directory} />
      {data.orders ? <>
        {overflowing ? <p className={styles.heatHint}>{`Kéo ngang trong bảng để xem đủ ${compact ? "7 ngày" : "24 giờ"}.`}</p> : null}
        <div ref={wrapRef} className={styles.heatWrap} role="region" aria-label={caption} tabIndex={0}>
          <table className={styles.heatTable} data-metric={metric} data-layout={compact ? "hours-down" : "hours-across"}>
            <caption className="sr-only">{caption}</caption>
            {compact ? <>
              <thead><tr><th scope="col">Giờ</th>{WEEKDAYS.map((_, weekday) => dayHeader(weekday, "col"))}</tr></thead>
              <tbody>{HOURS.map((hour) => <tr key={hour}>{hourHeader(hour, "row")}{grid.map((row) => cell(row[hour]))}</tr>)}</tbody>
            </> : <>
              <thead><tr><th scope="col"><span className="sr-only">Thứ</span></th>{HOURS.map((hour) => hourHeader(hour, "col"))}</tr></thead>
              <tbody>{grid.map((row, weekday) => <tr key={weekday}>{dayHeader(weekday, "row")}{row.map(cell)}</tr>)}</tbody>
            </>}
          </table>
        </div>
        <div className={styles.heatLegend}>
          <span aria-hidden="true">Ít</span>{Array.from({ length: HEAT_STEPS }, (_, index) => <i key={index} data-level={index + 1} aria-hidden="true" />)}<span aria-hidden="true">Nhiều</span>
          {metric === "actual_commission" && !amountsHidden() ? <span className={styles.heatUnit}>{`Số trong ô: ${unit.label}`}</span> : null}
        </div>
      </> : <p className={styles.empty}>Chưa có đơn nào trong phạm vi này.</p>}
    </section>
  );
}

function orderHoursInterpretation(peaks: OrderHoursCell[], metric: OrderHoursMetric, data: OrderHoursResponse) {
  const first = peaks[0];
  if (!first) return metric === "orders" ? "Các đơn trong phạm vi này chưa có giờ đặt." : "Chưa có khung giờ nào có hoa hồng thực tế trong phạm vi này.";
  const where = `${WEEKDAYS[first.weekday]}, ${hourRange(first.hour)}`;
  const value = metric === "orders" ? `${integer.format(first.orders)} đơn` : formatMoney(first.actual_commission);
  const ties = peaks.length > 1 ? ` Cùng mức với ${integer.format(peaks.length - 1)} khung giờ khác.` : "";
  const lead = metric === "orders" ? "Đông đơn nhất" : "Hoa hồng cao nhất";
  return `${lead}: ${where} với ${value} trên tổng ${metric === "orders" ? `${integer.format(data.orders)} đơn` : formatMoney(data.actual_commission)}.${ties}`;
}

function ChartDataTable({ rows, periodHref, label, seriesKey }: { seriesKey: TrendSeriesKey; rows: AnalyticsResponse["trend"]; periodHref: (period: string) => string; label: (account: string) => string }) {
  const target = hasDailyTarget(rows);
  // The chart draws one figure, so the column holds the same one.
  const previous = hasPreviousDay(rows) ? TREND_SERIES.find((item) => item.key === seriesKey) : undefined;
  // A not-imported day shows "—" and no link: it has no orders to open, and 0 would be a claim.
  return <details className={styles.dataDisclosure}><summary>Xem bảng dữ liệu biểu đồ</summary><div className={styles.tableWrap} role="region" aria-label="Bảng dữ liệu xu hướng" tabIndex={0}><table><caption className="sr-only">{`Dữ liệu hoa hồng và tiền đã nhận theo kỳ; độ phủ dữ liệu ${COVERAGE_ESTIMATE}`}</caption><thead><tr><th>Kỳ</th><th>Dữ liệu</th><th>Đơn</th><th>GMV thực tế</th><th>Hoa hồng</th>{previous ? <th>{`${previous.label} kỳ trước`}</th> : null}{target ? <><th>Mục tiêu ngày</th><th>Kết quả</th></> : null}<th>Đã nhận</th></tr></thead><tbody>{rows.map((row) => <tr key={row.period}><td>{row.coverage === "not_imported" ? formatDay(row.period) : <Link href={periodHref(row.period)} aria-label={`Xem đơn của kỳ ${formatDay(row.period)}`}>{formatDay(row.period)}</Link>}</td><td>{coverageText(row, label)}</td><td>{row.orders == null ? "—" : integer.format(row.orders)}</td><td>{formatMoney(row.actual_gmv)}</td><td>{formatMoney(row.actual_commission)}</td>{previous ? <td>{previousText(row, previous)}</td> : null}{target ? <><td>{formatMoney(row.daily_target)}</td><td>{row.target_met === false ? <span className={styles.missedGlyph} aria-hidden="true">▼ </span> : null}{targetResultText(row)}</td></> : null}<td>{formatMoney(row.final_received)}</td></tr>)}</tbody></table></div></details>;
}

function ChartEvidence({ children, compact, summary }: { children: ReactNode; compact: boolean; summary: string }) {
  const [expanded, setExpanded] = useState(false);
  if (!compact) return <div className={styles.chartBody}>{children}</div>;
  return (
    <details className={styles.chartDisclosure} onToggle={(event) => setExpanded(event.currentTarget.open)}>
      <summary>{summary}</summary>
      {expanded ? <div className={styles.chartBody}>{children}</div> : null}
    </details>
  );
}

function trendInterpretation(rows: AnalyticsResponse["trend"]) {
  // Read from the last period with a value; a not-imported neighbour is no comparison, not a drop to 0.
  // A reverse loop, not findLastIndex: Android WebViews before 97 do not have it (minWebViewVersion 80 still allows them).
  let index = rows.length - 1;
  while (index >= 0 && rows[index].actual_commission == null) index -= 1;
  // Today is still running: next to a full yesterday it would always read as a drop.
  if (index > 0 && rows[index].period === vietnamToday() && rows[index - 1].actual_commission != null) index -= 1;
  if (index < 0) return "Chưa có mốc thời gian đủ để đọc xu hướng trong phạm vi này.";
  const latest = rows[index];
  const value = latest.actual_commission ?? 0;
  const previous = rows[index - 1]?.actual_commission;
  if (previous == null) return `Kỳ ${formatDay(latest.period)} ghi nhận ${formatMoney(value)} hoa hồng thực tế.`;
  const delta = value - previous;
  if (delta === 0) return `Kỳ ${formatDay(latest.period)} giữ nguyên hoa hồng so với mốc liền trước, ở mức ${formatMoney(value)}.`;
  return `Kỳ ${formatDay(latest.period)} ${delta > 0 ? "tăng" : "giảm"} ${formatMoney(Math.abs(delta))} hoa hồng so với mốc liền trước.`;
}

function breakdownInterpretation(rows: AnalyticsBreakdownRow[], mode: "status" | "account", directory: AccountDirectory) {
  const leading = rows[0];
  if (!leading) return mode === "status" ? "Chưa có trạng thái đơn hàng để phân tích." : "Chưa có tài khoản phát sinh dữ liệu trong phạm vi này.";
  const label = mode === "status" ? statusLabel(leading.status) : directory.label(leading.account);
  return mode === "status"
    ? `${label} đang có quy mô lớn nhất với ${integer.format(leading.orders)} đơn và ${formatMoney(leading.gross_gmv)} GMV.`
    : `${label} đang đóng góp nhiều nhất: ${percent(leading.commission_share)} hoa hồng trong phạm vi.`;
}
