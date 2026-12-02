"use client";

import { ImportChanges, loadImportChanges } from "@/lib/api";
import { formatMoney, integer, statusLabel } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import styles from "@/components/pages/imports.module.css";

function signedMoney(value: number) {
  return value > 0 ? `+${formatMoney(value)}` : formatMoney(value);
}

/** Presentation only: every number and the comparison basis come from `/api/v1/imports/{id}/changes`. */
export function ImportChangeSummary({ changes }: { changes: ImportChanges }) {
  const { inserted, updated } = changes;
  const changed = inserted.lines + updated.lines;
  return (
    <div className={styles.changeSummary} data-testid="import-change-summary">
      {changed ? (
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
      {changes.unchanged_lines ? <p>{integer.format(changes.unchanged_lines)} dòng trùng, giữ nguyên số liệu.</p> : null}
      {changed && changes.still_current_lines < changed ? (
        <p>Lần nhập sau đã thay {integer.format(changed - changes.still_current_lines)} dòng; {integer.format(changes.still_current_lines)} dòng vẫn là số liệu hiện tại.</p>
      ) : null}
      {changes.lines_with_undone_predecessor ? (
        <p className={styles.changeNote}>{integer.format(changes.lines_with_undone_predecessor)} dòng được so với dữ liệu còn lại sau lần hoàn tác.</p>
      ) : null}
    </div>
  );
}

/** Loads one batch's changes when mounted; the history mounts it only once its row is expanded. */
export function LoadedImportChanges({ batchId }: { batchId: number }) {
  const { data, error } = useApi(`import-changes:${batchId}`, () => loadImportChanges(batchId), "Không tải được thay đổi của lần nhập này.");
  if (error) return <p className={styles.changeError} role="alert">{error}</p>;
  if (!data) return <p className={styles.changeLoading}>Đang tính thay đổi…</p>;
  return <ImportChangeSummary changes={data} />;
}
