"use client";

import { ReactNode, useEffect, useId, useRef, useState } from "react";
import { CurrentUser } from "@/lib/api";
import { statusLabel } from "@/lib/format";
import { Alert, Button, ErrorState } from "@/components/ui-system";

export function canWrite(user: CurrentUser | null) {
  return user?.role === "operator" || user?.role === "owner";
}

export function isOwner(user: CurrentUser | null) {
  return user?.role === "owner";
}

export function Notice({ text }: { text: string }) {
  return <section data-slot="alert" data-tone="danger" className="notice" role="alert">{text}</section>;
}

/** A failed load with a retry. `inline` keeps the page (and any cached data) on screen and shows a compact alert above it. */
export function LoadError({ message, onRetry, inline = false }: { message: string; onRetry: () => void; inline?: boolean }) {
  const retry = <Button type="button" onClick={onRetry}>Thử lại</Button>;
  return inline
    ? <Alert tone="danger" title={message} actions={retry} />
    : <div role="alert"><ErrorState title="Không tải được dữ liệu" description={message} action={retry} /></div>;
}

/** Khung xương giữ đúng chỗ nội dung sắp hiện, thay cho một dòng chữ "Đang tải…" làm nhảy layout. */
export function Skeleton({ rows = 4, tall = false, label }: { rows?: number; tall?: boolean; label: string }) {
  return (
    <div data-slot="loading-state" className="skeleton-grid" role="status" aria-busy="true" aria-label={label}>
      <div className="skeleton-row">
        {Array.from({ length: rows }, (_, index) => <div className="skeleton" key={index} />)}
      </div>
      {tall ? <div className="skeleton tall" /> : null}
      <span className="sr-only">{label}</span>
    </div>
  );
}

export function StateCard({ text }: { text: string }) {
  return <section data-slot="empty-state" className="section panel"><p className="empty">{text}</p></section>;
}

export function StatusBadge({ status }: { status: string | null | undefined }) {
  const normalized = status?.toLowerCase() ?? "unknown";
  const tone = normalized === "settled" ? "success" : normalized === "pending" ? "warning" : normalized === "ineligible" ? "danger" : "neutral";
  return <span data-slot="badge" data-tone={tone} className="status-badge" data-status={normalized}>{statusLabel(status)}</span>;
}

/**
 * Hộp xác nhận dùng chung cho mọi thao tác nguy hiểm, dựng trên thẻ `dialog` native: gộp phần
 * xem trước ảnh hưởng và ô gõ cụm xác nhận vào cùng một chỗ thay vì hộp thoại của trình duyệt.
 */
export function ConfirmDialog({
  open,
  title,
  confirmLabel = "Xác nhận",
  confirmation,
  anyCase = false,
  busy = false,
  children,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  confirmLabel?: string;
  confirmation?: string;
  /** Takes the phrase in any letter case. Only for what can be imported again; never for erasing. */
  anyCase?: boolean;
  busy?: boolean;
  children?: ReactNode;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [phrase, setPhrase] = useState("");
  // Nhiều hộp xác nhận cùng tồn tại trong một trang, nên id phải riêng cho từng hộp.
  const id = useId();

  useEffect(() => {
    const dialog = ref.current;
    if (!dialog) return;
    if (open && !dialog.open) dialog.showModal();
    if (!open && dialog.open) dialog.close();
  }, [open]);

  // Phone keyboards choose the letter case themselves; the caller sends its own copy of the phrase on, not this text.
  const cased = (text: string) => (anyCase ? text.toUpperCase() : text);
  const ready = !confirmation || cased(phrase.trim()) === cased(confirmation);
  return (
    <dialog
      data-slot="dialog"
      className="confirm-dialog"
      ref={ref}
      aria-labelledby={`${id}-title`}
      aria-busy={busy || undefined}
      // Chromium lets a page refuse only so many close requests in a row, so the browser is told not to make any.
      closedby={busy ? "none" : undefined}
      onClose={() => setPhrase("")}
      onCancel={(event) => {
        event.preventDefault();
        // Like the disabled cancel button: Escape and Android's Back do not close a dialog that is at work.
        if (!busy) onCancel();
      }}
    >
      <h2 id={`${id}-title`}>{title}</h2>
      {children ? <div>{children}</div> : null}
      {confirmation ? (
        <div className="field">
          <label htmlFor={`${id}-phrase`}>Nhập chính xác <strong>{confirmation}</strong></label>
          <input id={`${id}-phrase`} value={phrase} autoComplete="off" autoCapitalize="characters" onChange={(event) => setPhrase(event.target.value)} />
          {/* Không khớp thì nút Xác nhận chỉ mờ đi, không nói lý do — dễ khiến tưởng app treo. */}
          {phrase && !ready ? <small className="hint" aria-live="polite">Chưa khớp với cụm ở trên.</small> : null}
        </div>
      ) : null}
      <div className="row-actions">
        <Button type="button" onClick={onCancel} disabled={busy}>Huỷ</Button>
        <Button type="button" tone="danger" onClick={onConfirm} disabled={busy || !ready}>{confirmLabel}</Button>
      </div>
    </dialog>
  );
}
