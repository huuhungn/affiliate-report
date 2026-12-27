"use client";

import { useEffect, useRef } from "react";
import { loadFilmNext, type FilmNext } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import { LoadError, Skeleton } from "@/components/ui";
import { FRESH_DAYS, MIN_VIDEOS, RECENT_DAYS, REST_DAYS } from "@/lib/film-next-limits";
import { formatDay, formatMoney, integer, vietnamToday } from "@/lib/format";
import { tiktokVideoUrl } from "@/lib/samples";
import { useApi } from "@/lib/use-api";
import page from "@/components/pages/analytics.module.css";
import styles from "./video-life-panel.module.css";

/** Products to film again, read from everything imported: the period and status filters do not apply. */
export function FilmNextPanel({ accounts, directory }: { accounts: string[]; directory: AccountDirectory }) {
  const { data, error, loading, retry } = useApi<FilmNext[]>(`film-next:${JSON.stringify([accounts, vietnamToday()])}`, () => loadFilmNext(accounts), "Không thể tải gợi ý quay lại.");
  const section = useRef<HTMLElement>(null);
  // Where the today card's row lands; built after the browser has looked for the anchor.
  useEffect(() => {
    if (window.location.hash !== "#quay-lai") return;
    section.current?.scrollIntoView();
    section.current?.focus({ preventScroll: true });
    // Landed: left in the address, it would take the focus again each time this tab is opened.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
  }, []);
  return (
    <section ref={section} id="quay-lai" tabIndex={-1} className={page.surface} aria-labelledby="film-next-title">
      <div className={page.panelHeading}><div><p className={page.sectionLabel}>Quay lại</p><h2 id="film-next-title">Nên quay lại sản phẩm nào?</h2></div></div>
      {error ? <LoadError inline={Boolean(data)} message={error} onRetry={retry} /> : null}
      {loading && !data ? <Skeleton rows={2} label="Đang tìm sản phẩm nên quay lại" /> : null}
      {data ? <>
        {data.length ? (
          <ol className={styles.videos} aria-label="Sản phẩm nên quay lại">
            {data.map((item) => (
              <li key={`${item.account}|${item.product_id}`}>
                <strong>{item.product_name}</strong>
                {accounts.length === 1 ? null : <small>{directory.label(item.account)}</small>}
                <small>{integer.format(item.videos)} video có đơn, mức giữa {formatMoney(item.per_video)} trong 30 ngày đầu</small>
                <small>Video có đơn gần nhất đăng {formatDay(item.last_posted).slice(0, 5)}, nghỉ {integer.format(item.rested)} ngày tính đến {formatDay(item.data_to)} · {RECENT_DAYS} ngày gần đây có {integer.format(item.recent_orders)} đơn</small>
                {item.not_yet.length ? <small>Chưa thấy đơn thành công ở: {item.not_yet.map(directory.label).join(", ")}</small> : null}
                <a className={page.link} href={tiktokVideoUrl(item.best_video)} target="_blank" rel="noreferrer" aria-label={`Mở video bán tốt nhất: ${item.product_name}`}>Mở video bán tốt nhất</a>
              </li>
            ))}
          </ol>
        ) : <p className={page.empty}>Chưa có sản phẩm nào đủ điều kiện: cần {MIN_VIDEOS} video có đơn đã đủ 30 ngày, mức giữa không thấp hơn mức các video của tài khoản thường mang về, video gần nhất cách ít nhất {REST_DAYS} ngày, vẫn có đơn gần đây và dữ liệu đơn mới trong vòng {FRESH_DAYS} ngày.</p>}
        <p className={page.footnote}>Chỉ tính video đã có đơn, vì tệp xuất không có video chưa bán được. Đơn đang chờ tính theo tỷ lệ thường giữ được của tài khoản, khi đã đủ đơn cũ để biết. Không theo kỳ đang lọc. Đây là số đã qua, không phải dự báo.</p>
      </> : null}
    </section>
  );
}
