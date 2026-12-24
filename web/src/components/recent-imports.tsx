"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { ImportHistoryRow } from "@/lib/api";
import { ChevronDown, FileClock, RotateCcw } from "lucide-react";
import { formatDateTime, integer } from "@/lib/format";
import { AccountIdentity } from "@/components/account-identity";
import { LoadError, Skeleton } from "@/components/ui";
import { LoadedImportChanges } from "@/components/import-change-summary";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "@/components/pages/imports.module.css";

function HistoryChanges({ batchId, filename, revision }: { batchId: number; filename: string; revision: string }) {
  // Mounted on first open only, so collapsed rows never call the API.
  const [opened, setOpened] = useState(false);
  return (
    <details className={styles.changeDetails} onToggle={(event) => { if (event.currentTarget.open) setOpened(true); }}>
      <summary>Xem thay đổi<span className="sr-only"> của {filename}</span><ChevronDown className={styles.guideChevron} size={16} aria-hidden="true" /></summary>
      {opened ? <LoadedImportChanges batchId={batchId} revision={revision} /> : null}
    </details>
  );
}

/** `rows` is null until the first load; an error keeps the rows already shown. */
export function RecentImports({ rows: loaded, error = "", onRetry, directory, onUndo }: { rows: ImportHistoryRow[] | null; error?: string; onRetry?: () => void; directory: AccountDirectory; onUndo?: (row: ImportHistoryRow) => void }) {
  const rows = useMemo(() => loaded ?? [], [loaded]);
  const listRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const [scrollable, setScrollable] = useState(false);
  // With the import time, an id that SQLite gave to a newer import still counts as a change.
  const batchList = rows.map((row) => `${row.id}@${row.created_at}`).join(",");
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    // Rows and expanded change summaries resize the children, not the capped list, so watch both.
    // 1 px of slack: fractional zoom can round scrollHeight up on a list that does not scroll.
    const observer = new ResizeObserver(() => {
      const next = list.scrollHeight > list.clientHeight + 1;
      // The list is about to lose its tab stop: move focus it holds to the heading, not the page body.
      if (!next && document.activeElement === list) headingRef.current?.focus();
      setScrollable(next);
    });
    observer.observe(list);
    for (const child of Array.from(list.children)) observer.observe(child);
    return () => observer.disconnect();
  }, [rows]);
  return (
    <section className={styles.historyPanel} id="recent-imports" aria-labelledby="recent-imports-title">
      <div className={styles.sectionHeading}>
        <div><p className="section-label">Lịch sử nhập dữ liệu</p><h2 id="recent-imports-title" ref={headingRef} tabIndex={-1}>Các lần nhập gần đây</h2></div>
        {loaded ? <span className={styles.historyCount}>{integer.format(rows.length)} lần</span> : null}
      </div>
      {error && onRetry ? <LoadError inline message={error} onRetry={onRetry} /> : null}
      {/* Only a list that actually scrolls needs its own tab stop, so keyboard users can scroll it (#69). */}
      <div
        ref={listRef}
        className={styles.historyList}
        data-testid="import-history-list"
        {...(scrollable ? { role: "region", "aria-label": "Danh sách các lần nhập, có thể cuộn", tabIndex: 0 } : {})}
      >
        {rows.length ? rows.map((item) => (
          <article className={`${styles.historyItem} import-item`} key={item.id}>
            <div className={styles.historyIcon}><FileClock size={18} aria-hidden="true" /></div>
            <div className={styles.historyBody}>
              <div className={styles.historyTitle}>
                <strong title={item.filename}>{item.filename}</strong>
                <time dateTime={item.created_at}>{formatDateTime(item.created_at)}</time>
              </div>
              <div className={`${styles.importAccountSummary} import-account-summary`}><AccountIdentity directory={directory} code={item.account} /></div>
              <dl className={styles.historyMetrics}>
                <div data-tone="success"><dt>Thêm</dt><dd>{integer.format(item.inserted)}</dd></div>
                <div><dt>Cập nhật</dt><dd>{integer.format(item.updated)}</dd></div>
                <div><dt>Trùng</dt><dd>{integer.format(item.unchanged)}</dd></div>
                <div data-tone={item.rejected ? "danger" : undefined}><dt>Lỗi</dt><dd>{integer.format(item.rejected)}</dd></div>
              </dl>
              {/* An import or undo changes the list and can change these answers, so open rows refetch. */}
              <HistoryChanges batchId={item.id} filename={item.filename} revision={batchList} />
            </div>
            {onUndo ? <button type="button" className={styles.undoButton} onClick={() => onUndo(item)}><RotateCcw size={16} aria-hidden="true" /> Hoàn tác lần nhập này</button> : null}
          </article>
        )) : !loaded ? (error ? null : <Skeleton rows={1} tall label="Đang tải lịch sử nhập" />) : <div className={styles.historyEmpty}><FileClock size={22} aria-hidden="true" /><p>Chưa có lịch sử. Hãy nhập tệp TikTok đầu tiên để bắt đầu.</p></div>}
      </div>
    </section>
  );
}
