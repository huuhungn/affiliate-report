import { loadMovers, rowOrdersHref, type AnalyticsResponse, type Mover, type Movers } from "@/lib/api";
import type { UrlFilters } from "@/components/filters";
import { RowLink, rowLinkHost } from "@/components/row-link";
import { LoadError, Skeleton } from "@/components/ui";
import { formatDay, formatMoney } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import styles from "./movers-panel.module.css";

const KIND: Record<Mover["kind"], string> = { up: "Tăng", down: "Giảm", new: "Mới có đơn", gone: "Không còn đơn" };

function MoverList({ title, rows, href }: { title: string; rows: Mover[]; href: (row: Mover) => string }) {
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
              <div className={styles.change}><b>{row.after > row.before ? "+" : ""}{formatMoney(row.after - row.before)}</b><small>{KIND[row.kind]}</small></div>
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
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={3} label="Đang tải thay đổi so với kỳ trước" />;
  return (
    <>
      <p className={styles.note}>Hoa hồng thực tế so với {formatDay(range.start)} – {formatDay(range.end)}, xếp theo mức thay đổi.</p>
      <div className={styles.columns}>
        <MoverList title="Sản phẩm" rows={data.products} href={(row) => rowOrdersHref(filters, { product_id: row.id })} />
        <MoverList title="Cửa hàng" rows={data.shops} href={(row) => rowOrdersHref(filters, { shop_id: row.id })} />
      </div>
    </>
  );
}

/** What changed since the range before. A range that was not fully imported gets no figures: its gaps would read as growth. */
export function MoversPanel({ filters, period }: { filters: UrlFilters; period: AnalyticsResponse["previous_period"] }) {
  if (!period || period.partial) return <p className={styles.note}>{period ? "Kỳ trước chưa nhập đủ" : "Kỳ trước chưa nhập"} nên chưa biết sản phẩm nào tăng hay giảm.</p>;
  return <MoverLists filters={filters} range={period.range} />;
}
