import Link from "next/link";
import type { ReactNode, RefObject } from "react";
import { loadProductDetail, type AnalyticsResponse, type ProductDetail } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import type { UrlFilters } from "@/components/filters";
import { LoadError, Skeleton } from "@/components/ui";
import { AppDialog } from "@/components/ui-system";
import { postedText, VideoLink } from "@/components/video-life-panel";
import { formatDay, formatMoney, integer, percent } from "@/lib/format";
import { useSampleList } from "@/lib/sample-store";
import { countdownText, samplesNamed, sampleStage, STAGE_LABELS } from "@/lib/samples";
import { dayColumns } from "@/lib/trend";
import { useApi } from "@/lib/use-api";
import { useNow } from "@/lib/use-now";
import styles from "./product-sheet.module.css";

type Period = { start: string; end: string };
const periodText = ({ start, end }: Period) => (start === end ? formatDay(start) : `${formatDay(start)} – ${formatDay(end)}`);

/** "+5 đơn" next to a figure of this range; nothing when the range before cannot be compared. */
function Change({ now, before, format }: { now: number; before: number | undefined; format: (value: number) => string }) {
  if (before === undefined) return null;
  const change = now - before;
  return <small data-tone={change > 0 ? "up" : change < 0 ? "down" : undefined}>{change ? `${change > 0 ? "+" : "−"}${format(Math.abs(change))}` : "Không đổi"}</small>;
}

function Figure({ label, value, children }: { label: string; value: string; children?: ReactNode }) {
  return <div><dt>{label}</dt><dd><strong>{value}</strong>{children}</dd></div>;
}

function DailyTrend({ trend, daily }: { trend: AnalyticsResponse["trend"]; daily: Record<string, number> }) {
  // Without a day-by-day coverage (no dates, or more than a year) an empty day could be a missing file.
  if (!trend.length || trend.some((row) => !row.coverage)) return null;
  const columns = dayColumns(trend, daily);
  const best = Math.max(0, ...columns.map((column) => column.value ?? 0));
  return (
    <section aria-labelledby="product-trend">
      <h3 id="product-trend">{columns[0].start === columns[0].end ? "Hoa hồng mỗi ngày" : "Hoa hồng theo cụm ngày"}</h3>
      <ol className={styles.trend}>
        {columns.map((column) => {
          const text = `${periodText(column)}: ${column.value === null ? "chưa nhập tệp" : `${formatMoney(column.value)}${column.partial ? " (chưa nhập đủ tệp)" : ""}`}`;
          return <li key={column.start} title={text} data-missing={column.value === null || undefined}><span className="sr-only">{text}</span><i aria-hidden="true" style={{ height: `${column.value && best ? Math.max((column.value / best) * 100, 3) : 0}%` }} /></li>;
        })}
      </ol>
      <p className={styles.axis} aria-hidden="true"><span>{formatDay(columns[0].start)}</span><span>{formatDay(columns[columns.length - 1].end)}</span></p>
      {columns.some((column) => column.value === null) ? <p className={styles.note}>Cột viền đứt là ngày chưa nhập tệp, không phải ngày không có đơn.</p> : null}
    </section>
  );
}

function Videos({ detail, accountOf }: { detail: ProductDetail; accountOf: (code: string) => string }) {
  const { videos, more_videos: more, other_commission: other } = detail;
  const rest = [
    more.videos ? `${integer.format(more.videos)} video khác ${formatMoney(more.actual_commission)}` : "",
    other ? `LIVE, cửa hàng và nguồn khác ${formatMoney(other)}` : "",
  ].filter(Boolean).join(" · ");
  return (
    <section aria-labelledby="product-videos">
      <h3 id="product-videos">Video đã bán sản phẩm này</h3>
      {videos.length ? (
        <ol className={styles.list}>
          {videos.map((video) => (
            <li key={`${video.account}|${video.content_id}`}>
              <div><strong>{postedText(video.posted_at)}</strong><small>{integer.format(video.orders)} đơn{accountOf(video.account)}</small><small className={styles.code}>Mã {video.content_id}</small><VideoLink contentId={video.content_id} /></div>
              <b>{formatMoney(video.actual_commission)}</b>
            </li>
          ))}
        </ol>
      ) : <p className={styles.note}>Không có đơn nào trong kỳ đến từ video.</p>}
      {rest ? <p className={styles.note}>Ngoài ra: {rest}.</p> : null}
    </section>
  );
}

/** Samples are matched by name, so a product without a sample of exactly one of its names says nothing. */
function Samples({ names, accounts, accountOf }: { names: readonly string[]; accounts: readonly string[]; accountOf: (code: string) => string }) {
  const now = useNow(60_000);
  const list = useSampleList() ?? [];
  const samples = [...new Set(names.flatMap((name) => samplesNamed(list, name, accounts)))];
  if (!samples.length) return null;
  return (
    <section aria-labelledby="product-samples">
      <h3 id="product-samples">Hàng mẫu cùng tên</h3>
      <ul className={styles.list}>
        {samples.map((task) => (
          <li key={task.id}>
            <div>
              <strong>{STAGE_LABELS[sampleStage(task, now)]}</strong>
              <small>{task.status === "posted" ? (task.posted_at ? new Date(task.posted_at).toLocaleDateString("vi-VN", { day: "2-digit", month: "2-digit", year: "numeric" }) : "") : countdownText(new Date(task.deadline_at), now)}{accountOf(task.account)}</small>
            </div>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** One product of the ranking: its figures against the range before, its days, the videos that sold it and its samples. */
export function ProductSheet({ product, filters, data, incomplete, directory, ordersHref, restoreFocusRef, onClose }: {
  product: { id: string; label: string };
  filters: UrlFilters;
  data: AnalyticsResponse;
  /** Names of the accounts with days of this range that were not imported yet. */
  incomplete: string[];
  directory: AccountDirectory;
  ordersHref: string;
  restoreFocusRef: RefObject<HTMLElement | null>;
  onClose: () => void;
}) {
  const scope = { accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end };
  const previous = data.previous_period && !data.previous_period.partial ? data.previous_period.range : null;
  const { data: detail, error, loading, retry } = useApi<ProductDetail>(`product-detail:${JSON.stringify([scope, product.id, previous])}`, () => loadProductDetail(scope, product.id, previous), "Không thể tải chi tiết sản phẩm.");
  const { start, end } = data.filters;
  // One account in scope needs no name on every line.
  const accountOf = (code: string) => (filters.accounts.length === 1 ? "" : ` · ${directory.label(code)}`);
  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      bodyLabel="Chi tiết sản phẩm, có thể cuộn"
      restoreFocusRef={restoreFocusRef}
      title={product.label}
      description={start && end ? `Từ ${formatDay(start)} đến ${formatDay(end)}` : "Mọi ngày đã nhập"}
      footer={<Link className="button-link" href={ordersHref}>Xem đơn của sản phẩm</Link>}
    >
      {error && !detail ? <LoadError message={error} onRetry={retry} /> : loading || !detail ? <Skeleton rows={4} label="Đang tải chi tiết sản phẩm" /> : (
        <div className={styles.body}>
          <div>
            <dl className={styles.figures}>
              <Figure label="Hoa hồng thực tế" value={formatMoney(detail.now.actual_commission)}><Change now={detail.now.actual_commission} before={detail.before?.actual_commission} format={formatMoney} /></Figure>
              <Figure label="Đơn" value={integer.format(detail.now.orders)}><Change now={detail.now.orders} before={detail.before?.orders} format={(value) => `${integer.format(value)} đơn`} /></Figure>
              <Figure label="GMV thực tế" value={formatMoney(detail.now.actual_gmv)}><Change now={detail.now.actual_gmv} before={detail.before?.actual_gmv} format={formatMoney} /></Figure>
              <Figure label="Tỷ lệ hoa hồng" value={percent(detail.now.effective_commission_rate)} />
              <Figure label="Dòng không hợp lệ" value={percent(detail.now.ineligible_rate)} />
            </dl>
            <p className={styles.note}>{previous ? `Thay đổi so với ${periodText(previous)}.` : `${data.previous_period ? "Kỳ trước chưa nhập đủ" : "Kỳ trước chưa nhập"} nên chưa so sánh được.`}{incomplete.length ? ` Kỳ này chưa nhập đủ ngày của ${incomplete.join(", ")}${previous ? ": mức giảm có thể chỉ do thiếu tệp" : ""}.` : ""}{detail.renamed ? " Gồm cả đơn ghi tên khác của cùng mã sản phẩm." : ""}</p>
          </div>
          <DailyTrend trend={data.trend} daily={detail.daily} />
          <Videos detail={detail} accountOf={accountOf} />
          <Samples names={detail.names} accounts={filters.accounts.length ? filters.accounts : directory.accounts} accountOf={accountOf} />
        </div>
      )}
    </AppDialog>
  );
}
