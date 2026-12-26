"use client";

import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent, type MouseEvent, type RefObject } from "react";
import { Pencil, Trash2 } from "lucide-react";
import { LoadError } from "@/components/ui";
import { AppDialog, Button, Field, IconButton, TextInput } from "@/components/ui-system";
import { deleteDreamFund, loadDreamFund, saveDreamFund, type DreamFund } from "@/lib/api";
import { fundProgress } from "@/lib/engine/race";
import type { ReportModel } from "@/lib/engine/report-model";
import { errorMessage, formatDay, formatMoney, vietnamToday } from "@/lib/format";
import { amountsHidden } from "@/lib/hide-amounts";
import { caretAfterGrouping, groupDigits, parseDraft } from "@/lib/target-draft";
import { refreshApi, useApi } from "@/lib/use-api";
import styles from "./race.module.css";

type Message = { tone: "success" | "danger"; text: string; /** The fund just removed, one press away from coming back. */ removed?: DreamFund };

/** A jar filled from the bottom; the figures are in the text beside it, so the drawing says nothing on its own. */
function Jar({ share, cheer }: { share: number; cheer: boolean }) {
  const clip = useId();
  const jar = "M22 14h56v8c0 4 12 9 12 22v62c0 9-6 15-15 15H25c-9 0-15-6-15-15V44c0-13 12-18 12-22Z";
  return (
    <svg className={styles.jar} data-full={share >= 1 || undefined} data-cheer={cheer || undefined} viewBox="0 0 100 126" aria-hidden="true">
      <clipPath id={clip}><path d={jar} /></clipPath>
      <g clipPath={`url(#${clip})`}>
        <rect className={styles.jarMoney} x="0" y="14" width="100" height="107" style={{ transform: `scaleY(${Math.min(share, 1)})` }} />
      </g>
      <path className={styles.jarGlass} d={jar} />
      <rect className={styles.jarLid} x="18" y="4" width="64" height="10" rx="3" />
    </svg>
  );
}

export function FundSection({ model, accounts, writable }: { model: ReportModel; accounts: readonly string[]; writable: boolean }) {
  const fund = useApi<{ fund: DreamFund | null }>("dream-fund", async () => ({ fund: await loadDreamFund() }), "Không thể tải quỹ ước mơ.");
  const root = useRef<HTMLElement>(null);
  const opener = useRef<HTMLElement>(null);
  const [editing, setEditing] = useState<{ fund: DreamFund | null } | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  const [busy, setBusy] = useState(false);

  async function run(action: () => Promise<void>, done: Message, failed: Message) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      refreshApi();
      setMessage(done);
      // The pressed button goes away with the fund or the message.
      root.current?.focus();
    } catch (reason) {
      setMessage({ ...failed, text: errorMessage(reason, failed.text) });
    } finally {
      setBusy(false);
    }
  }
  const remove = (item: DreamFund) => run(deleteDreamFund, { tone: "success", text: `Đã xoá quỹ "${item.name}".`, removed: item }, { tone: "danger", text: "Không thể xoá quỹ." });
  const putBack = (item: DreamFund) => run(() => saveDreamFund(item), { tone: "success", text: `Đã đưa lại quỹ "${item.name}".` }, { tone: "danger", text: "Không thể lưu quỹ.", removed: item });
  const open = (event: MouseEvent<HTMLElement>, item: DreamFund | null) => {
    opener.current = event.currentTarget;
    setMessage(null);
    setEditing({ fund: item });
  };

  // Nobody saves a price that cannot be read.
  const locked = amountsHidden();
  const item = fund.data?.fund ?? null;
  return (
    <section ref={root} tabIndex={-1} className={styles.surface} aria-labelledby="fund-title">
      <div className={styles.heading}>
        <div><p className={styles.sectionLabel}>Quỹ ước mơ</p><h2 id="fund-title">{item ? item.name : "Bạn đang để dành cho món gì?"}</h2></div>
        {item && writable ? (
          <div className={styles.actions}>
            <IconButton label="Sửa quỹ" disabled={locked} onClick={(event) => open(event, item)}><Pencil size={16} aria-hidden="true" /></IconButton>
            <IconButton label="Xoá quỹ" aria-busy={busy || undefined} onClick={() => void remove(item)}><Trash2 size={16} aria-hidden="true" /></IconButton>
          </div>
        ) : null}
      </div>
      {!fund.data ? (
        fund.error ? <LoadError inline message={fund.error} onRetry={fund.retry} /> : <p className={styles.note} role="status">Đang tải quỹ…</p>
      ) : item ? (
        <FundBody key={`${item.since}|${item.price}|${item.name}`} item={item} model={model} accounts={accounts} writable={writable} next={writable && !locked ? (event) => open(event, null) : undefined} />
      ) : (
        <div className={styles.fundBody}>
          <Jar share={0} cheer={false} />
          <div>
            <p>Đặt tên một món bạn muốn mua và giá của nó. Tiền TikTok đã quyết toán sẽ đổ dần vào hũ.</p>
            {writable ? <Button type="button" disabled={locked} onClick={(event) => open(event, null)}>Đặt món đầu tiên</Button> : <p className={styles.note}>Tài khoản chỉ xem nên không đặt được quỹ.</p>}
          </div>
        </div>
      )}
      <div className={styles.fundStatus}>
        <span role="status" data-tone={message?.tone}>{message?.text ?? ""}</span>
        {message?.removed ? <Button type="button" tone="quiet" loading={busy} onClick={() => void putBack(message.removed!)}>Hoàn tác</Button> : null}
      </div>
      {locked && writable ? <p className={styles.note}>Đang ẩn số tiền: hiện lại để đặt hoặc sửa quỹ.</p> : null}
      {editing ? (
        <FundDialog
          fund={editing.fund}
          restoreFocusRef={opener}
          onClose={() => setEditing(null)}
          onSaved={(saved) => {
            setEditing(null);
            setMessage({ tone: "success", text: `Đã lưu quỹ "${saved.name}".` });
          }}
        />
      ) : null}
    </section>
  );
}

function FundBody({ item, model, accounts, writable, next }: { item: DreamFund; model: ReportModel; accounts: readonly string[]; writable: boolean; next?: (event: MouseEvent<HTMLElement>) => void }) {
  const progress = fundProgress(model, accounts, item, vietnamToday());
  const full = progress.left === 0;
  // The jar cheers once; only someone who can record that sees it.
  const [cheer] = useState(() => full && writable && !item.cheered);
  useEffect(() => {
    // A failed save only means the jar cheers again next time.
    if (cheer && !item.cheered) saveDreamFund({ ...item, cheered: true }).then(refreshApi, () => {});
  }, [cheer, item]);
  const share = progress.saved / item.price;
  const percent = Math.min(100, Math.floor(share * 100));
  return (
    <div className={styles.fundBody}>
      <Jar share={share} cheer={cheer} />
      <div>
        {full ? (
          <>
            <p className={styles.figure} data-cheer={cheer || undefined}>Đầy hũ rồi!</p>
            <p>Đã có {formatMoney(progress.saved)} cho món {formatMoney(item.price)}.</p>
            {next ? <Button type="button" onClick={next}>Đặt món tiếp theo</Button> : null}
          </>
        ) : (
          <>
            <p className={styles.figure}>Còn {formatMoney(progress.left)}</p>
            <p>Đã có {formatMoney(progress.saved)} trên {formatMoney(item.price)}{amountsHidden() ? "" : ` (${percent}%)`}.</p>
            <p>
              {progress.fullOn ? <>Với nhịp 30 ngày quyết toán gần nhất (đến {formatDay(progress.paceTo)}), đầy vào khoảng <strong>{formatDay(progress.fullOn)}</strong>.</>
                : progress.perDay === null ? "Chưa có tiền quyết toán trong 30 ngày gần đây nên chưa đoán được ngày đầy."
                : "Với nhịp 30 ngày quyết toán gần nhất, còn hơn hai năm mới đầy."}
            </p>
          </>
        )}
        <p className={styles.note}>Tính tiền đã quyết toán từ ngày {formatDay(item.since)}, mọi tài khoản đang hoạt động.</p>
      </div>
    </div>
  );
}

function FundDialog({ fund, restoreFocusRef, onClose, onSaved }: { fund: DreamFund | null; restoreFocusRef: RefObject<HTMLElement | null>; onClose: () => void; onSaved: (fund: DreamFund) => void }) {
  const formId = useId();
  const [name, setName] = useState(fund?.name ?? "");
  const [price, setPrice] = useState(fund ? groupDigits(String(fund.price)) : "");
  const [since, setSince] = useState(fund?.since ?? vietnamToday());
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  function typePrice(event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const grouped = groupDigits(input.value);
    const caret = caretAfterGrouping(input.value, input.selectionStart ?? input.value.length, grouped);
    input.value = grouped;
    input.setSelectionRange(caret, caret);
    setPrice(grouped);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const next: DreamFund = { name: name.trim(), price: parseDraft(price) ?? 0, since };
    // A new name keeps the cheer; a new price or start day is a new jar to fill.
    if (fund?.cheered && fund.price === next.price && fund.since === next.since) next.cheered = true;
    setBusy(true);
    setError("");
    try {
      await saveDreamFund(next);
      refreshApi();
      onSaved(next);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu quỹ."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(value) => { if (!value) onClose(); }}
      title={fund ? "Sửa quỹ ước mơ" : "Đặt quỹ ước mơ"}
      description="Mỗi lúc một món. Quỹ được lưu cùng tài khoản, mở máy nào cũng thấy."
      restoreFocusRef={restoreFocusRef}
      footer={<Button type="submit" form={formId} loading={busy}>Lưu quỹ</Button>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void save(event)}>
        <Field label="Món bạn muốn">
          {({ id }) => <TextInput id={id} value={name} maxLength={60} required autoComplete="off" placeholder="Điện thoại mới" onChange={(event) => setName(event.target.value)} />}
        </Field>
        <Field label="Giá (₫)">
          {({ id }) => <TextInput id={id} value={price} inputMode="numeric" required autoComplete="off" placeholder="30.000.000" onChange={typePrice} />}
        </Field>
        <Field label="Tính tiền nhận từ ngày">
          {({ id }) => <TextInput id={id} type="date" value={since} required onChange={(event) => setSince(event.target.value)} />}
        </Field>
        {error ? <p className={styles.problem} role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}
