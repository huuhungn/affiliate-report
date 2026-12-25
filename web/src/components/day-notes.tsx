"use client";

import { useId, useRef, useState, type SyntheticEvent } from "react";
import { MessageSquarePlus, Pencil, Trash2 } from "lucide-react";
import { deleteDayNote, saveDayNote, type DayNote } from "@/lib/api";
import { errorMessage, formatDay, formatShortDay } from "@/lib/format";
import { refreshApi } from "@/lib/use-api";
import { Alert, AppDialog, Button, Field, IconButton, TextInput } from "@/components/ui-system";
import styles from "./day-notes.module.css";

type Message = { tone: "success" | "danger"; text: string; /** The note just removed, one press away from coming back. */ removed?: DayNote };

/** Under the trend chart: the notes of the days it draws (`days`), with add, edit and remove for who can write. */
export function DayNotes({ notes, loadError, days, writable }: { notes: DayNote[]; loadError: string; days: string[]; writable: boolean }) {
  const root = useRef<HTMLDivElement>(null);
  /** The note being edited, or "new". */
  const [editing, setEditing] = useState<DayNote | "new" | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);
  const shown = notes.filter((note) => days.includes(note.day));

  async function run(action: () => Promise<void>, done: Message, failed: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      refreshApi();
      setMessage(done);
      // The pressed button goes away with its row or message.
      root.current?.querySelector<HTMLElement>("[data-add-note]")?.focus();
    } catch (reason) {
      setMessage({ tone: "danger", text: errorMessage(reason, failed) });
    } finally {
      setBusy(false);
    }
  }

  const remove = (note: DayNote) => run(() => deleteDayNote(note.day), { tone: "success", text: `Đã xoá ghi chú ngày ${formatDay(note.day)}.`, removed: note }, "Không thể xoá ghi chú.");
  const putBack = (note: DayNote) => run(() => saveDayNote(note.day, note.text), { tone: "success", text: `Đã đưa lại ghi chú ngày ${formatDay(note.day)}.` }, "Không thể lưu ghi chú.");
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
                  <IconButton label={`Sửa ghi chú ngày ${formatDay(note.day)}`} onClick={() => { setMessage(null); setEditing(note); }}><Pencil size={16} aria-hidden="true" /></IconButton>
                  <IconButton label={`Xoá ghi chú ngày ${formatDay(note.day)}`} aria-busy={busy || undefined} onClick={() => void remove(note)}><Trash2 size={16} aria-hidden="true" /></IconButton>
                </span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      <div className={styles.footer}>
        {writable ? <Button type="button" tone="quiet" data-add-note="" leading={<MessageSquarePlus size={16} aria-hidden="true" />} onClick={() => { setMessage(null); setEditing("new"); }}>Thêm ghi chú</Button> : null}
        <span className={styles.status} role="status" data-tone={status?.tone}>{status?.text ?? ""}</span>
        {message?.removed ? <Button type="button" tone="quiet" loading={busy} onClick={() => void putBack(message.removed!)}>Hoàn tác</Button> : null}
      </div>
      {editing ? (
        <DayNoteDialog
          notes={notes}
          note={editing === "new" ? null : editing}
          lastDay={days[days.length - 1]}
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

function DayNoteDialog({ notes, note, lastDay, onClose, onSaved }: { notes: DayNote[]; /** null adds one. */ note: DayNote | null; lastDay: string; onClose: () => void; onSaved: (day: string) => void }) {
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
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={note ? `Sửa ghi chú ngày ${formatDay(note.day)}` : "Thêm ghi chú"}
      description="Mỗi ngày một ghi chú, dùng chung cho mọi tài khoản."
      footer={<>
        <Button type="button" onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>Lưu ghi chú</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        {note ? null : (
          <Field label="Ngày">
            {({ id }) => <TextInput id={id} type="date" required value={day} onChange={(event) => setDay(event.target.value)} />}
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
