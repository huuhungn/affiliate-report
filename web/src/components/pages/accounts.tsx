"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import { Archive, ArchiveRestore, Pencil, Plus, Save, Upload } from "lucide-react";
import { AccountItem, createAccount, loadAccounts, updateAccount } from "@/lib/api";
import { Badge } from "@/components/ui-system";
import { LoadError, Skeleton } from "@/components/ui";
import { refreshApi, useApi } from "@/lib/use-api";
import { reloadSamples } from "@/lib/sample-store";
import { errorMessage, integer } from "@/lib/format";
import styles from "./accounts.module.css";

type Draft = { display_name: string; display_order: string };
/** `code` names the account the message belongs to; "" is the form for a new one. */
type Message = { code: string; tone: "success" | "danger"; text: string };

const savedDraft = (record: AccountItem): Draft => ({ display_name: record.display_name, display_order: String(record.display_order) });

export function AccountsPage() {
  const { data, error, loading, retry } = useApi("accounts", loadAccounts, "Không thể tải danh sách tài khoản.");
  const [created, setCreated] = useState({ code: "", display_name: "" });
  const [editing, setEditing] = useState("");
  // Only the open form, so another account's save or another device's change never wipes what is being typed.
  const [draft, setDraft] = useState<Draft>({ display_name: "", display_order: "" });
  const [busy, setBusy] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  // Closing a form or moving a card to the other list removes the focused button; go on at its replacement.
  const focusNext = useRef("");
  useEffect(() => {
    const target = focusNext.current && document.getElementById(focusNext.current);
    if (!target) return;
    focusNext.current = "";
    // Only when the focus was really lost: whoever went on to another field stays there.
    if (document.activeElement === document.body) target.focus();
  });

  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={3} label="Đang tải danh sách tài khoản" />;

  const active = data.items.filter((record) => record.active);
  const archived = data.items.filter((record) => !record.active);

  async function run(code: string, work: () => Promise<string>, failure: string) {
    if (busy) return;
    setBusy(code || "new");
    setMessage(null);
    try {
      setMessage({ code, tone: "success", text: await work() });
      refreshApi();
      reloadSamples();
    } catch (reason) {
      focusNext.current = "";
      setMessage({ code, tone: "danger", text: errorMessage(reason, failure) });
    } finally {
      setBusy("");
    }
  }

  function create(event: FormEvent) {
    event.preventDefault();
    const code = created.code.trim().toUpperCase();
    const refuse = (text: string) => {
      setMessage({ code: "", tone: "danger", text });
      document.getElementById("new-account-code")?.focus();
    };
    if (!code) return refuse("Hãy nhập mã tài khoản.");
    // Same rule as ACCOUNT_CODE_RE in lib/cloud/settings-model.ts (upper case only, because `code`
    // is already upper-cased); checked here so a bad code gets a clear message before any write.
    if (!/^[A-Z0-9_.-]{1,64}$/.test(code)) return refuse("Mã tài khoản chỉ gồm A-Z, 0-9, _, - hoặc dấu chấm, tối đa 64 ký tự.");
    void run("", async () => {
      await createAccount({ code, display_name: created.display_name.trim() || code });
      // The next account may already be half typed: a save can take seconds.
      setCreated((now) => (now === created ? { code: "", display_name: "" } : now));
      return `Đã tạo tài khoản ${code}.`;
    }, "Không thể tạo tài khoản.");
  }

  function save(event: FormEvent, record: AccountItem) {
    event.preventDefault();
    const display_name = draft.display_name.trim();
    const display_order = Number(draft.display_order);
    const refuse = (text: string) => setMessage({ code: record.code, tone: "danger", text });
    if (!display_name) return refuse("Tên hiển thị không được để trống.");
    if (!draft.display_order.trim() || !Number.isInteger(display_order)) return refuse("Thứ tự hiển thị phải là số nguyên.");
    void run(record.code, async () => {
      await updateAccount(record.code, { display_name, display_order });
      focusNext.current = `account-edit-${record.code}`;
      setEditing((open) => (open === record.code ? "" : open));
      return "Đã lưu thay đổi.";
    }, "Không thể cập nhật tài khoản.");
  }

  function toggleArchived(record: AccountItem) {
    void run(record.code, async () => {
      await updateAccount(record.code, { active: !record.active });
      // The button in the other list, once the reload has put the card there.
      focusNext.current = `account-archive-${record.code}-${!record.active}`;
      return record.active
        ? "Đã lưu trữ. Số liệu của tài khoản này không còn tính vào báo cáo cho tới khi bạn kích hoạt lại."
        : "Đã kích hoạt lại. Số liệu của tài khoản này được tính vào báo cáo.";
    }, "Không thể cập nhật tài khoản.");
  }

  function status(code: string) {
    const own = message?.code === code ? message : null;
    return <p className={styles.message} data-tone={own?.tone} role="status">{own?.text ?? ""}</p>;
  }

  function accountCard(record: AccountItem) {
    const open = editing === record.code;
    return (
      <li className={styles.card} key={record.code} data-state={record.active ? "active" : "archived"}>
        <div className={styles.identity}>
          <strong>{record.display_name}</strong>
          <span className={styles.code}>Mã: {record.code}</span>
        </div>
        <div className={styles.actions}>
          {record.active ? <Link className="button-link secondary-link" href={`/imports/?account=${encodeURIComponent(record.code)}`} aria-label={`Nhập tệp cho ${record.display_name}`}><Upload size={15} aria-hidden="true" /> Nhập tệp</Link> : <Badge>Đã lưu trữ</Badge>}
          <button
            id={`account-edit-${record.code}`}
            type="button"
            aria-expanded={open}
            aria-label={`Sửa ${record.display_name}`}
            onClick={() => {
              setDraft(savedDraft(record));
              setEditing(open ? "" : record.code);
              setMessage(null);
            }}
          ><Pencil size={15} aria-hidden="true" /> Sửa</button>
          <button id={`account-archive-${record.code}-${record.active}`} type="button" aria-disabled={Boolean(busy) || undefined} aria-label={`${record.active ? "Lưu trữ" : "Kích hoạt lại"} ${record.display_name}`} onClick={() => toggleArchived(record)}>
            {record.active ? <Archive size={15} aria-hidden="true" /> : <ArchiveRestore size={15} aria-hidden="true" />} {record.active ? "Lưu trữ" : "Kích hoạt lại"}
          </button>
        </div>
        {open ? (
          <form className={styles.editForm} aria-label={`Sửa ${record.display_name}`} onSubmit={(event) => save(event, record)}>
            <div className="field"><label htmlFor={`account-name-${record.code}`}>Tên hiển thị</label><input id={`account-name-${record.code}`} autoFocus maxLength={128} value={draft.display_name} onChange={(event) => setDraft({ ...draft, display_name: event.target.value })} /></div>
            <div className="field"><label htmlFor={`account-order-${record.code}`}>Thứ tự hiển thị</label><input id={`account-order-${record.code}`} type="number" step="1" value={draft.display_order} onChange={(event) => setDraft({ ...draft, display_order: event.target.value })} /></div>
            <button className="primary" type="submit" aria-disabled={Boolean(busy) || undefined}><Save size={15} aria-hidden="true" /> {busy === record.code ? "Đang lưu…" : "Lưu thay đổi"}</button>
          </form>
        ) : null}
        {status(record.code)}
      </li>
    );
  }

  return (
    <section className={`${styles.page} accounts-workflow-page`}>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      <form className={styles.create} aria-labelledby="new-account-title" onSubmit={create}>
        <h2 id="new-account-title">Thêm tài khoản</h2>
        <div className={styles.createFields}>
          <div className="field"><label htmlFor="new-account-code">Mã tài khoản</label><input id="new-account-code" autoComplete="off" autoCapitalize="characters" maxLength={64} value={created.code} onChange={(event) => setCreated({ ...created, code: event.target.value })} placeholder="Ví dụ: SHOP_1 hoặc sarah.reign" /></div>
          <div className="field"><label htmlFor="new-account-name">Tên hiển thị (không bắt buộc)</label><input id="new-account-name" autoComplete="off" maxLength={128} value={created.display_name} onChange={(event) => setCreated({ ...created, display_name: event.target.value })} placeholder="Để trống sẽ dùng mã tài khoản" /></div>
          <button type="submit" aria-disabled={Boolean(busy) || undefined}><Plus size={16} aria-hidden="true" /> {busy === "new" ? "Đang tạo…" : "Tạo tài khoản"}</button>
        </div>
        {status("")}
      </form>
      <section className={styles.section} aria-labelledby="active-accounts-title">
        <h2 id="active-accounts-title">Đang dùng <span className={styles.count}>{integer.format(active.length)}</span></h2>
        {active.length ? <ul className={styles.list}>{active.map(accountCard)}</ul> : <p className="empty">Chưa có tài khoản đang dùng. Hãy tạo tài khoản để bắt đầu nhập dữ liệu.</p>}
      </section>
      {archived.length ? (
        <section className={styles.section} aria-labelledby="archived-accounts-title">
          <h2 id="archived-accounts-title">Đã lưu trữ <span className={styles.count}>{integer.format(archived.length)}</span></h2>
          <p className="subtle">Không tính vào báo cáo và không nhận tệp mới; đơn hàng cũ vẫn được giữ.</p>
          <ul className={styles.list}>{archived.map(accountCard)}</ul>
        </section>
      ) : null}
    </section>
  );
}
