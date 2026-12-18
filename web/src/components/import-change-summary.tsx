"use client";

import { useState } from "react";
import { ImportChanges, loadImportChanges } from "@/lib/api";
import { formatMoney, integer, statusLabel } from "@/lib/format";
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
