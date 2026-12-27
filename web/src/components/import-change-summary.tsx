"use client";

import { useState } from "react";
import Link from "next/link";
import { ImportChanges, loadImportChanges, loadImportReceipt } from "@/lib/api";
import { formatDay, formatMoney, integer, statusLabel } from "@/lib/format";
import type { ImportReceipt } from "@/lib/import-receipt";
import { useApi } from "@/lib/use-api";
import styles from "@/components/pages/imports.module.css";

function signedMoney(value: number) {
  return value > 0 ? `+${formatMoney(value)}` : formatMoney(value);
}

/** Presentation only: every number and the comparison basis come from `loadImportChanges` in lib/api.ts. */
export function ImportChangeSummary({ changes }: { changes: ImportChanges }) {
  const { inserted, updated } = changes;
  return (
    <div className={styles.changeSummary} data-testid="import-change-summary">
      {inserted.lines || updated.lines ? (
        <ul className={styles.changeLines}>
          {inserted.lines ? (
            <li><strong>{integer.format(inserted.lines)} dòng mới</strong> · hoa hồng thực tế {signedMoney(inserted.actual_commission)} · GMV thực tế {signedMoney(inserted.actual_gmv)}</li>
          ) : null}
          {updated.lines ? (
            <li><strong>{integer.format(updated.lines)} dòng cập nhật</strong> · hoa hồng thực tế {signedMoney(updated.delta.actual_commission)} · GMV thực tế {signedMoney(updated.delta.actual_gmv)}</li>
          ) : null}
          {changes.status_transitions.map((item) => (
            <li key={`${item.from}-${item.to}`}>{integer.format(item.lines)} dòng chuyển từ {statusLabel(item.from)} sang {statusLabel(item.to)}</li>
          ))}
        </ul>
      ) : <p><strong>Không có dòng nào thay đổi</strong></p>}
      {/* Duplicates have no version of their own, so this holds for the moment of import only. */}
      {changes.unchanged_lines ? <p>{integer.format(changes.unchanged_lines)} dòng trùng với dữ liệu đã có lúc nhập.</p> : null}
      {changes.superseded_lines ? (
        <p>Lần nhập sau đã thay {integer.format(changes.superseded_lines)} dòng; {integer.format(changes.still_current_lines)} dòng vẫn là số liệu hiện tại.</p>
      ) : null}
      {changes.lines_with_undone_predecessor ? (
        <p className={styles.changeNote}>{integer.format(changes.lines_with_undone_predecessor)} dòng được so với dữ liệu còn lại sau lần hoàn tác.</p>
      ) : null}
    </div>
  );
}

/** One upload's changes in the creator's terms: orders and money rather than lines. */
export function ImportReceiptSummary({ receipt }: { receipt: ImportReceipt }) {
  const { changedLines, newOrders, settledOrders, settledMoney, commissionChange, ineligibleOrders, ineligibleMoney, recordDay, recordMonth, milestone, unsettledOrders, unsettledMoney, reopenedOrders, reopenedMoney } = receipt;
  const nothingElse = !newOrders && !settledOrders && !commissionChange && !ineligibleOrders && !recordDay && !recordMonth;
  return (
    <div className={`${styles.changeSummary} ${styles.receipt}`} data-testid="import-receipt">
      {!changedLines ? <p><strong>Không có gì thay đổi</strong>: mọi dòng trong tệp đã có trong dữ liệu.</p> : (
        <>
          {unsettledOrders || reopenedOrders ? (
            <div className={styles.changeError}>
              {unsettledOrders ? <p><strong>{integer.format(unsettledOrders)} đơn đã quyết toán quay lại chờ quyết toán</strong> · tiền đã nhận giảm {formatMoney(unsettledMoney)}.</p> : null}
              {reopenedOrders ? <p><strong>{integer.format(reopenedOrders)} đơn không đủ điều kiện quay lại chờ quyết toán</strong> · hoa hồng bị cộng lại {formatMoney(reopenedMoney)}.</p> : null}
              <p>Có vẻ bạn vừa nhập một tệp cũ sau tệp mới hơn. Nếu đúng, hãy hoàn tác lần nhập này (nút Hoàn tác, hoặc ở mục Các lần nhập gần đây) để lấy lại số liệu mới.</p>
            </div>
          ) : null}
          <p><strong>Lần nhập này thay đổi gì</strong></p>
          <ul className={styles.changeLines}>
            {newOrders ? <li><strong>{integer.format(newOrders)} đơn mới</strong></li> : null}
            {settledOrders ? <li><strong>{integer.format(settledOrders)} đơn vừa quyết toán</strong> · tiền đã nhận {signedMoney(settledMoney)}</li> : null}
            {commissionChange ? <li>Hoa hồng thực tế {signedMoney(commissionChange)}</li> : null}
            {ineligibleOrders ? <li><strong>{integer.format(ineligibleOrders)} đơn chuyển sang không đủ điều kiện</strong> · mất {formatMoney(ineligibleMoney)} hoa hồng</li> : null}
            {recordDay ? <li><strong>Kỷ lục ngày mới</strong> · {formatMoney(recordDay.value)} ({formatDay(recordDay.period)})</li> : null}
            {recordMonth ? <li><strong>Kỷ lục tháng mới</strong> · {formatMoney(recordMonth.value)} (tháng {recordMonth.period.slice(5)}/{recordMonth.period.slice(0, 4)})</li> : null}
            {milestone ? <li><strong>Qua mốc {formatMoney(milestone)}</strong> hoa hồng cộng dồn · <Link href="/race/#cot-moc">xem Đường đua</Link></li> : null}
            {nothingElse ? <li>{integer.format(changedLines)} dòng được cập nhật; số đơn và hoa hồng không đổi.</li> : null}
          </ul>
          {recordDay || recordMonth ? <p>Kỷ lục xét trong 12 tháng gần nhất, tính mọi tài khoản và trạng thái.</p> : null}
        </>
      )}
    </div>
  );
}

/** The receipt of the new batches of one upload; it sits in a live region, so it brings no status role of its own. */
export function LoadedImportReceipt({ batchIds, revision }: { batchIds: number[]; revision: string | number }) {
  const { data, error } = useApi(`import-receipt:${batchIds.join(",")}:${revision}`, () => loadImportReceipt(batchIds), "Không tổng hợp được thay đổi của lần nhập này.");
  if (error) return <p className={styles.changeError}>{error}</p>;
  return data ? <ImportReceiptSummary receipt={data} /> : null;
}

/**
 * Loads one batch's changes when mounted; the history mounts it only once its row is expanded.
 * `revision` changes after any import or undo, which can change the answer, so it refetches in place.
 */
export function LoadedImportChanges({ batchId, revision }: { batchId: number; revision: string | number }) {
  const { data, error } = useApi(`import-changes:${batchId}:${revision}`, () => loadImportChanges(batchId), "Không tải được thay đổi của lần nhập này.");
  // A refresh keeps the last answer on screen until the new one arrives: no flicker, and no loading status announced again.
  const [shown, setShown] = useState(data);
  if (data && data !== shown) setShown(data);
  const changes = data ?? shown;
  if (error) return <p className={styles.changeError} role="alert">{error}</p>;
  if (!changes) return <p className={styles.changeLoading} role="status">Đang tính thay đổi…</p>;
  return <ImportChangeSummary changes={changes} />;
}
