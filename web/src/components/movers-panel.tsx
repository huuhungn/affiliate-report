import { loadMovers, rowOrdersHref, type AnalyticsResponse, type Mover, type Movers } from "@/lib/api";
import type { UrlFilters } from "@/components/filters";
import { RowLink, rowLinkHost } from "@/components/row-link";
import { LoadError, Skeleton } from "@/components/ui";
import { formatDay, formatMoney } from "@/lib/format";
import { comparisonNote } from "@/lib/trend";
import { useApi } from "@/lib/use-api";
import styles from "./movers-panel.module.css";

const KIND: Record<Mover["kind"], string> = { up: "Tăng", down: "Giảm", new: "Mới có đơn", gone: "Không còn đơn" };
// Under a status filter a product may well have orders, only none with that status.
const KIND_FILTERED: Record<Mover["kind"], string> = { ...KIND, new: "Mới ở trạng thái đang lọc", gone: "Hết ở trạng thái đang lọc" };

function MoverList({ title, rows, kinds, href }: { title: string; rows: Mover[]; kinds: typeof KIND; href: (row: Mover) => string }) {
  return (
    <div>
      <h3 className={styles.title}>{title}</h3>
      {rows.length ? (
        <ol className={styles.list} aria-label={`${title} thay đổi nhiều nhất`}>
          {rows.map((row) => (
            <li key={row.id} className={rowLinkHost} data-rising={row.after > row.before || undefined}>
              <div>
                <strong><RowLink href={row.kind === "gone" ? undefined : href(row)} label={`Xem đơn của ${row.label}`}>{row.label}</RowLink></strong>
                <small>{formatMoney(row.before)} → {formatMoney(row.after)}</small>
              </div>
              <div className={styles.change}><b>{row.after > row.before ? "+" : ""}{formatMoney(row.after - row.before)}</b><small>{kinds[row.kind]}</small></div>
            </li>
          ))}
        </ol>
      ) : <p className={styles.note}>Không có thay đổi.</p>}
    </div>
  );
}

function MoverLists({ filters, range }: { filters: UrlFilters; range: { start: string; end: string } }) {
  const scope = { accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end };
  const { data, error, loading, retry } = useApi<Movers>(`movers:${JSON.stringify([scope, range])}`, () => loadMovers(scope, range), "Không thể tải thay đổi so với kỳ trước.");
  const kinds = filters.statuses.length ? KIND_FILTERED : KIND;
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={3} label="Đang tải thay đổi so với kỳ trước" />;
  return (
    <>
      <p className={styles.note}>Hoa hồng thực tế so với {formatDay(range.start)} – {formatDay(range.end)}, xếp theo mức thay đổi.</p>
      <div className={styles.columns}>
        <MoverList title="Sản phẩm" rows={data.products} kinds={kinds} href={(row) => rowOrdersHref(filters, { product_id: row.id })} />
        <MoverList title="Cửa hàng" rows={data.shops} kinds={kinds} href={(row) => rowOrdersHref(filters, { shop_id: row.id })} />
      </div>
    </>
  );
}

/** What changed since the range before. A range that was not fully imported gets no figures: its gaps would read as growth. */
export function MoversPanel({ filters, period, viewed, incomplete }: { filters: UrlFilters; period: AnalyticsResponse["previous_period"]; viewed: AnalyticsResponse["viewed_gap"]; /** Names of the accounts with days of this range that were not imported yet. */ incomplete: string[] }) {
  if (!period || period.partial) {
    const missing = viewed?.all ? comparisonNote(period, viewed) : period ? "Kỳ trước chưa nhập đủ" : "Kỳ trước chưa nhập";
    return <p className={styles.note}>{missing} nên chưa biết sản phẩm nào tăng hay giảm.</p>;
  }
  return (
    <>
      {incomplete.length ? <p className={styles.warning}>Kỳ này chưa nhập đủ ngày của {incomplete.join(", ")}: mức giảm bên dưới có thể chỉ do thiếu tệp.</p> : null}
      <MoverLists filters={filters} range={period.range} />
    </>
  );
}
