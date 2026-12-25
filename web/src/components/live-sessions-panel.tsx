import { loadLiveSessions, type LiveSession, type LiveSessions } from "@/lib/api";
import type { ComparedProduct } from "@/lib/engine/live-sessions";
import { MIN_COMPARE_ORDERS, sellingLead } from "@/lib/selling-lead";
import type { AccountDirectory } from "@/lib/account-directory";
import type { UrlFilters } from "@/components/filters";
import { LoadError } from "@/components/ui";
import { formatDay, formatMoney, integer } from "@/lib/format";
import { amountsHidden } from "@/lib/hide-amounts";
import { useApi } from "@/lib/use-api";
import page from "@/components/pages/analytics.module.css";
import styles from "./video-life-panel.module.css";

function orderTimes({ first_at, last_at }: LiveSession) {
  if (!first_at || !last_at) return "Chưa rõ giờ đặt đơn";
  const [from, to] = [first_at, last_at].map((at) => ({ day: formatDay(at.slice(0, 10)), time: at.slice(11, 16) }));
  if (from.day !== to.day) return `${from.day} ${from.time} – ${to.day} ${to.time}`;
  return `${from.day} · ${from.time === to.time ? from.time : `${from.time}–${to.time}`}`;
}

function leadText(product: ComparedProduct) {
  // Which way is ahead, and by how much, would tell about the hidden amounts.
  const lead = amountsHidden() ? null : sellingLead(product);
  if (!lead) return null;
  if (!lead.side) return "Mỗi buổi LIVE và mỗi video ra hoa hồng gần như nhau.";
  const [ahead, behind] = lead.side === "live" ? ["buổi LIVE", "video"] : ["video", "buổi LIVE"];
  return lead.times === null ? `Mỗi ${ahead} ra hoa hồng nhiều hơn mỗi ${behind}.` : `Mỗi ${ahead} ra hoa hồng gấp ${lead.times.toLocaleString("vi-VN")} lần mỗi ${behind}.`;
}

/** The products sold both ways: what each session with orders and each video with orders earned. */
function LiveVsVideo({ products }: { products: ComparedProduct[] }) {
  return (
    <div className={styles.block}>
      <h3>LIVE so với video, theo sản phẩm</h3>
      <p className={styles.note}>Sản phẩm trong phạm vi đang xem có từ {MIN_COMPARE_ORDERS} đơn ở cả LIVE lẫn video, hoa hồng cao trước. Chỉ tính buổi LIVE và video đã có đơn: buổi hay video không bán được gì không có trong tệp của TikTok.</p>
      <ul className={styles.videos} aria-label="So sánh LIVE và video theo sản phẩm">
        {products.map((product) => {
          const lead = leadText(product);
          return (
            <li key={product.id}>
              <strong>{product.name}</strong>
              {lead ? <span>{lead}</span> : null}
              {([["buổi LIVE", "buổi", product.live], ["video", "video", product.video]] as const).map(([label, unit, side]) => (
                <small key={label}>Mỗi {label} có đơn: {formatMoney(side.actual_commission / side.contents)} · {integer.format(side.contents)} {unit}, {integer.format(side.orders)} đơn, tổng {formatMoney(side.actual_commission)}</small>
              ))}
            </li>
          );
        })}
      </ul>
    </div>
  );
}

/** What each LIVE sold. The whole section stays away while the viewed scope has no LIVE order. */
export function LiveSessionsPanel({ filters, directory }: { filters: UrlFilters; directory: AccountDirectory }) {
  const scope = { accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end };
  const { data, error, loading, retry } = useApi<LiveSessions>(`live-sessions:${JSON.stringify(scope)}`, () => loadLiveSessions(scope), "Không thể tải các buổi LIVE.");
  if ((loading || !data?.total) && !(error && !data)) return null;
  return (
    <section className={page.surface}>
      <div className={page.panelHeading}><div><p className={page.sectionLabel}>Hoa hồng theo buổi LIVE</p><h2>Buổi LIVE</h2></div></div>
      {error ? <LoadError inline={Boolean(data)} message={error} onRetry={retry} /> : null}
      {data ? <>
        <p className={styles.note}>{integer.format(data.total)} buổi LIVE có đơn trong phạm vi đang xem, hoa hồng tổng cộng {formatMoney(data.actual_commission)}.{data.total > data.sessions.length ? ` Dưới đây là ${integer.format(data.sessions.length)} buổi mới nhất.` : ""} Giờ ghi là giờ đặt của đơn đầu và đơn cuối (giờ Việt Nam), không phải giờ bắt đầu và kết thúc LIVE.</p>
        <ol className={styles.videos} aria-label="Buổi LIVE mới nhất">
          {data.sessions.map((session) => (
            <li key={`${session.account}|${session.content_id}`}>
              <div className={styles.head}><strong>{orderTimes(session)}</strong><b>{formatMoney(session.actual_commission)}</b></div>
              <small>{integer.format(session.orders)} đơn · {integer.format(session.products)} sản phẩm{filters.accounts.length === 1 ? "" : ` · ${directory.label(session.account)}`}</small>
              {session.best_product ? <small>Bán tốt nhất: {session.best_product.name} · {formatMoney(session.best_product.actual_commission)}</small> : null}
              <small className={styles.code}>Mã {session.content_id}</small>
            </li>
          ))}
        </ol>
        {data.compared.length ? <LiveVsVideo products={data.compared} /> : null}
      </> : null}
    </section>
  );
}
