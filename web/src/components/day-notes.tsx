"use client";

import { useId, useRef, useState, type MouseEvent, type RefObject, type SyntheticEvent } from "react";
import { MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { deleteDayNote, saveDayNote, type DayNote } from "@/lib/api";
import { errorMessage, formatDay, formatShortDay } from "@/lib/format";
import { NOTE_DAYS } from "@/lib/trend";
import { refreshApi } from "@/lib/use-api";
import { Alert, AppDialog, Button, Field, IconButton, TextInput } from "@/components/ui-system";
import styles from "./day-notes.module.css";

type Message = { tone: "success" | "danger"; text: string; /** The note just removed, one press away from coming back. */ removed?: DayNote };

/** Under the trend chart: the notes of the days it draws (`days`), with add, edit and remove for who can write. */
export function DayNotes({ notes, loadError, days, writable }: { notes: DayNote[]; loadError: string; days: string[]; writable: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  /** The button that opened the dialog. */
  const opener = useRef<HTMLElement>(null);
  /** The note being edited, or "new". */
  const [editing, setEditing] = useState<DayNote | "new" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = notes.filter((note) => days.includes(note.day));

  function openDialog(event: MouseEvent<HTMLElement>, target: DayNote | "new") {
    opener.current = event.currentTarget;
    setMessage(null);
    setEditing(target);
  }

  async function run(action: () => Promise<void>, done: Message, failed: Message) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      refreshApi();
      setMessage(done);
      // The pressed button goes away with its row or message; who has moved on during a slow write stays there.
      const focused = document.activeElement;
      if (focused === document.body || root.current?.contains(focused)) root.current?.querySelector<HTMLElement>("[data-add-note]")?.focus();
    } catch (reason) {
      setMessage({ ...failed, text: errorMessage(reason, failed.text) });
    } finally {
      setBusy(false);
    }
  }

  const remove = (note: DayNote) => run(() => deleteDayNote(note.day), { tone: "success", text: `Đã xoá ghi chú ngày ${formatDay(note.day)}.`, removed: note }, { tone: "danger", text: "Không thể xoá ghi chú." });
  const putBack = async (note: DayNote) => {
    // Another device may have written this day since; the list can still hold the removed note itself for a moment.
    if (notes.some((item) => item.day === note.day && item.text !== note.text)) setMessage({ tone: "danger", text: `Ngày ${formatDay(note.day)} đã có ghi chú khác nên không thể hoàn tác.` });
    else await run(() => saveDayNote(note.day, note.text), { tone: "success", text: `Đã đưa lại ghi chú ngày ${formatDay(note.day)}.` }, { tone: "danger", text: "Không thể lưu ghi chú.", removed: note });
  };
  const status = message ?? (loadError ? { tone: "danger" as const, text: loadError } : null);

  if (!writable && !shown.length && !status) return null;
  return (
    <div ref={root} className={styles.notes}>
      {shown.length ? (
        <ul className={styles.list} aria-label="Ghi chú trên biểu đồ">
          {shown.map((note) => (
            <li key={note.day}>
              <span className={styles.text}><time dateTime={note.day}>{formatShortDay(note.day)}</time> · {note.text}</span>
              {writable ? (
                <span className={styles.actions}>
                  <IconButton label={`Sửa ghi chú ngày ${formatDay(note.day)}`} onClick={(event) => openDialog(event, note)}><Pencil size={16} aria-hidden="true" /></IconButton>
                  <IconButton label={`Xoá ghi chú ngày ${formatDay(note.day)}`} aria-busy={busy || undefined} onClick={() => void remove(note)}><Trash2 size={16} aria-hidden="true" /></IconButton>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.footer}>
        {writable ? <Button type="button" tone="quiet" data-add-note="" leading={<MessageSquarePlus size={16} aria-hidden="true" />} onClick={(event) => openDialog(event, "new")}>Thêm ghi chú</Button> : null}
        <span className={styles.status} role="status" data-tone={status?.tone}>{status?.text ?? ""}</span>
        {message?.removed ? <Button type="button" tone="quiet" loading={busy} onClick={() => void putBack(message.removed!)}>Hoàn tác</Button> : null}
      </div>
      {editing ? (
        <DayNoteDialog
          notes={notes}
          note={editing === "new" ? null : editing}
          lastDay={days[days.length - 1]}
          restoreFocusRef={opener}
          onClose={() => setEditing(null)}
          onSaved={(day) => {
            setEditing(null);
            setMessage({ tone: "success", text: `Đã lưu ghi chú ngày ${formatDay(day)}.${days.includes(day) ? "" : " Ngày này chưa có trên biểu đồ đang xem."}` });
          }}
        />
      ) : null}
    </div>
  );
}

function DayNoteDialog({ notes, note, lastDay, restoreFocusRef, onClose, onSaved }: { notes: DayNote[]; /** null adds one. */ note: DayNote | null; lastDay: string; restoreFocusRef: RefObject<HTMLElement | null>; onClose: () => void; onSaved: (day: string) => void }) {
  const formId = useId();
  const [day, setDay] = useState(note?.day ?? lastDay);
  const [text, setText] = useState(note?.text ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const replaced = note ? undefined : notes.find((item) => item.day === day);

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (saving) return;
    setSaving(true);
    setError("");
    try {
      await saveDayNote(day, text);
      refreshApi();
      onSaved(day);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu ghi chú."));
      setSaving(false);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open && !saving) onClose(); }}
      restoreFocusRef={restoreFocusRef}
      title={note ? `Sửa ghi chú ngày ${formatDay(note.day)}` : "Thêm ghi chú"}
      description="Mỗi ngày một ghi chú, dùng chung cho mọi tài khoản."
      footer={<>
        <Button type="button" disabled={saving} onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>Lưu ghi chú</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        {note ? null : (
          <Field label="Ngày">
            {({ id }) => <TextInput id={id} type="date" required min={NOTE_DAYS.first} max={NOTE_DAYS.last} value={day} onChange={(event) => setDay(event.target.value)} />}
          </Field>
        )}
        <Field label="Nội dung" hint={replaced ? `Ngày này đã có ghi chú "${replaced.text}". Lưu sẽ thay nội dung cũ.` : "Tối đa 120 ký tự."}>
          {({ id, describedBy }) => <TextInput id={id} required autoComplete="off" value={text} placeholder="Ví dụ: chạy quảng cáo, phiên live" aria-describedby={describedBy} onChange={(event) => setText(event.target.value)} />}
        </Field>
        {error ? <Alert tone="danger" title={error} /> : null}
      </form>
    </AppDialog>
  );
}
