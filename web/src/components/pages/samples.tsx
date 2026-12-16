"use client";

import { useEffect, useId, useMemo, useState, type SyntheticEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlarmClock, CalendarPlus, Clapperboard, ExternalLink, PackageOpen, Pencil, Plus, Search, Trash2 } from "lucide-react";
import { createSamples, deleteSample, loadSamples, updateSample, type CurrentUser } from "@/lib/api";
import {
  EXTENSION_DAYS,
  STATUS_LABELS,
  URGENCY_LABELS,
  countdownText,
  datePlusDays,
  deadlineFromInputs,
  groupOpenSamples,
  keepLiveUntil,
  localInputs,
  onTimeStats,
  productNamesFromText,
  requiredDailyPace,
  sampleUrgency,
  shortDate,
  timeOfDay,
  urgencyCounts,
  type SampleStatus,
  type SampleTask,
  type SampleUrgency,
} from "@/lib/samples";
import { errorMessage, integer } from "@/lib/format";
import { canWrite } from "@/components/ui";
import { AccountIdentity } from "@/components/account-identity";
import { AppDialog, Button, EmptyState, ErrorState, Field, LoadingState, NativeSelect, SegmentedControl, TextArea, TextInput } from "@/components/ui-system";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "./samples.module.css";

type Filter = "open" | SampleUrgency;
type Message = { tone: "success" | "danger"; text: string };

const STATUSES: SampleStatus[] = ["todo", "filmed", "posted"];
const FILTERS: Filter[] = ["open", "overdue", "urgent", "soon", "later", "done"];
const FILTER_LABELS: Record<Filter, string> = { ...URGENCY_LABELS, open: "Đang làm" };
const PRESET_DAYS = [7, 14, EXTENSION_DAYS + 14];
const MAX_NAMES = 100;

/** The device clock, refreshed every 15 s and whenever the page comes back into view. */
function useNow(stepMs = 15_000) {
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const tick = () => setNow(new Date());
    const timer = window.setInterval(tick, stepMs);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [stepMs]);
  return now;
}

export function SamplesPage({ user, accounts, directory }: { user: CurrentUser; accounts: string[]; directory: AccountDirectory }) {
  const writer = canWrite(user);
  const now = useNow();
  const [items, setItems] = useState<SampleTask[] | null>(null);
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [filter, setFilter] = useState<Filter>("open");
  const [account, setAccount] = useState("");
  const [query, setQuery] = useState("");
  // The command palette opens this page with ?new=1; closing the dialog drops the flag so the action works again here.
  const askedToAdd = useSearchParams().get("new") === "1";
  const router = useRouter();
  const pathname = usePathname();
  const [addingState, setAdding] = useState(false);
  const adding = addingState || (askedToAdd && writer && accounts.length > 0);
  const closeAdding = () => {
    setAdding(false);
    if (askedToAdd) router.replace(pathname, { scroll: false });
  };
  const [editing, setEditing] = useState<SampleTask | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    loadSamples().then(
      (data) => { if (active) { setItems(data.items); setLoadError(""); } },
      (reason) => { if (active) setLoadError(errorMessage(reason, "Không thể tải danh sách hàng mẫu.")); },
    );
    return () => { active = false; };
  }, [loadAttempt]);

  const replace = (task: SampleTask) => setItems((current) => (current ?? []).map((item) => (item.id === task.id ? task : item)));

  async function setStatus(task: SampleTask, status: SampleStatus) {
    if (task.status === status) return;
    setBusyId(task.id);
    try {
      replace(await updateSample(task.id, { status }));
      setMessage({ tone: "success", text: `${task.product_name}: ${STATUS_LABELS[status]}.` });
    } catch (reason) {
      setMessage({ tone: "danger", text: errorMessage(reason, "Không thể đổi trạng thái.") });
    } finally {
      setBusyId((current) => (current === task.id ? null : current));
    }
  }

  const scoped = useMemo(() => {
    const needle = query.trim().toLocaleLowerCase("vi");
    return (items ?? []).filter((task) => (!account || task.account === account)
      && (!needle || `${task.product_name} ${task.note ?? ""}`.toLocaleLowerCase("vi").includes(needle)));
  }, [account, items, query]);
  const counts = urgencyCounts(scoped, now);
  const open = scoped.filter((task) => task.status !== "posted");
  const visibleOpen = filter === "open" ? open : filter === "done" ? [] : open.filter((task) => sampleUrgency(task, now) === filter);
  const groups = groupOpenSamples(visibleOpen, now);
  const posted = scoped.filter((task) => task.status === "posted").sort((a, b) => Date.parse(b.posted_at ?? "") - Date.parse(a.posted_at ?? ""));
  const pace = requiredDailyPace(open, now);
  const onTime = onTimeStats(scoped);
  const narrowed = Boolean(account || query.trim());
  const filterCount = (key: Filter) => (key === "open" ? open.length : counts[key]);

  if (loadError && items === null) {
    return <ErrorState title="Không tải được hàng mẫu" description={loadError} action={<Button onClick={() => setLoadAttempt((value) => value + 1)}>Thử lại</Button>} />;
  }
  if (items === null) return <LoadingState label="Đang tải hàng mẫu…" />;

  const addButton = writer ? (
    <Button tone="primary" leading={<Plus size={16} aria-hidden="true" />} onClick={() => setAdding(true)} disabled={!accounts.length}>Thêm hàng mẫu</Button>
  ) : null;

  return (
    <section className={styles.page} aria-labelledby="samples-heading">
      <div className={styles.heading}>
        <div>
          <h2 id="samples-heading">Việc cần lên video</h2>
          <p className={styles.subtle}>Còn ≤ 3 ngày: đỏ · còn ≤ 5 ngày: vàng · tính theo ngày trên lịch.</p>
        </div>
        {addButton ?? <span className={styles.readOnly}>Chỉ xem</span>}
      </div>

      {message ? <p className={styles.message} data-tone={message.tone} role={message.tone === "danger" ? "alert" : "status"}>{message.text}</p> : null}

      {items.length === 0 ? (
        <EmptyState
          icon={PackageOpen}
          title="Chưa có hàng mẫu nào"
          description={accounts.length
            ? "Thêm sản phẩm mẫu và hạn chót lên video. Dán cả danh sách, mỗi dòng một sản phẩm."
            : "Tạo tài khoản TikTok trước, rồi thêm hàng mẫu cho từng tài khoản."}
          action={addButton}
        />
      ) : (
        <>
          <div className={styles.summary} role="group" aria-label="Lọc theo hạn chót">
            {FILTERS.map((key) => (
              <button key={key} type="button" className={styles.chip} data-urgency={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                <span>{FILTER_LABELS[key]}</span>
                <strong>{integer.format(filterCount(key))}</strong>
              </button>
            ))}
          </div>

          <dl className={styles.insights}>
            <div>
              <dt>Nhịp cần giữ</dt>
              <dd>{pace ? `${integer.format(pace)} video/ngày` : "Không còn video chờ"}</dd>
            </div>
            <div>
              <dt>Đăng đúng hạn</dt>
              <dd>{onTime.posted ? `${integer.format(onTime.onTime)}/${integer.format(onTime.posted)} video` : "Chưa có video đã đăng"}</dd>
            </div>
            <div>
              <dt>Giờ trên máy</dt>
              <dd><time dateTime={now.toISOString()}>{timeOfDay(now)} · {shortDate(now)}</time></dd>
            </div>
          </dl>

          <div className={styles.toolbar}>
            <Field label="Tài khoản">
              {({ id }) => (
                <NativeSelect id={id} value={account} onChange={(event) => setAccount(event.target.value)}>
                  <option value="">Tất cả tài khoản</option>
                  {accounts.map((code) => <option key={code} value={code}>{directory.label(code)}</option>)}
                </NativeSelect>
              )}
            </Field>
            <Field label="Tìm sản phẩm" className={styles.search}>
              {({ id }) => (
                <span className={styles.searchWrap}>
                  <Search size={16} aria-hidden="true" />
                  <TextInput id={id} type="search" value={query} placeholder="Tên sản phẩm hoặc ghi chú" onChange={(event) => setQuery(event.target.value)} />
                </span>
              )}
            </Field>
          </div>

          {filter === "done" && posted.length === 0 ? (
            <EmptyState icon={Clapperboard} title="Chưa có video nào đã đăng" description={"Bấm \"Đã đăng\" trên một sản phẩm khi video đã lên sóng."} />
          ) : null}

          {filter !== "done" && groups.length === 0 ? (
            <EmptyState
              icon={Clapperboard}
              title={open.length ? "Không có hàng mẫu ở mức hạn này" : narrowed ? "Không có hàng mẫu khớp bộ lọc" : "Đã đăng hết video"}
              description={open.length ? "Chọn \"Đang làm\" để xem toàn bộ việc còn lại." : narrowed ? "Đổi tài khoản hoặc từ khoá tìm kiếm." : "Không còn sản phẩm nào chờ lên video."}
              action={open.length || narrowed ? <Button onClick={() => { setFilter("open"); setAccount(""); setQuery(""); }}>Xem tất cả việc còn lại</Button> : null}
            />
          ) : null}

          {groups.map((group) => (
            <section key={group.key} className={styles.group} aria-labelledby={`group-${group.key}`}>
              <h3 id={`group-${group.key}`} className={styles.groupHeading} data-urgency={group.urgency}>
                {group.heading}<span>{integer.format(group.items.length)} sản phẩm</span>
              </h3>
              <ul className={styles.list}>
                {group.items.map((task) => (
                  <SampleRow key={task.id} task={task} now={now} directory={directory} writer={writer} busy={busyId === task.id} onStatus={setStatus} onEdit={setEditing} />
                ))}
              </ul>
            </section>
          ))}

          {posted.length ? (
            <details className={styles.posted} open={filter === "done"}>
              <summary>Đã đăng ({integer.format(posted.length)})</summary>
              <ul className={styles.list}>
                {posted.map((task) => (
                  <SampleRow key={task.id} task={task} now={now} directory={directory} writer={writer} busy={busyId === task.id} onStatus={setStatus} onEdit={setEditing} />
                ))}
              </ul>
            </details>
          ) : null}
        </>
      )}

      {adding ? (
        <AddSamplesDialog
          accounts={accounts}
          directory={directory}
          defaultAccount={account || accounts[0] || ""}
          onClose={closeAdding}
          onCreated={(created) => {
            setItems((current) => [...(current ?? []), ...created]);
            setFilter("open");
            setMessage({ tone: "success", text: `Đã thêm ${integer.format(created.length)} hàng mẫu.` });
            closeAdding();
          }}
        />
      ) : null}
      {editing ? (
        <EditSampleDialog
          key={editing.id}
          task={editing}
          accounts={accounts}
          directory={directory}
          onClose={() => setEditing(null)}
          onSaved={(task) => {
            replace(task);
            setMessage({ tone: "success", text: `Đã lưu ${task.product_name}.` });
            setEditing(null);
          }}
          onDeleted={(task) => {
            setItems((current) => (current ?? []).filter((item) => item.id !== task.id));
            setMessage({ tone: "success", text: `Đã xoá ${task.product_name}.` });
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

function SampleRow({ task, now, directory, writer, busy, onStatus, onEdit }: {
  task: SampleTask;
  now: Date;
  directory: AccountDirectory;
  writer: boolean;
  busy: boolean;
  onStatus: (task: SampleTask, status: SampleStatus) => void;
  onEdit: (task: SampleTask) => void;
}) {
  const urgency = sampleUrgency(task, now);
  const deadline = new Date(task.deadline_at);
  const keepUntil = task.posted_at ? keepLiveUntil(task.posted_at) : null;
  return (
    <li className={styles.item} data-urgency={urgency} aria-busy={busy || undefined}>
      <div className={styles.itemMain}>
        <p className={styles.name}>{task.product_name}</p>
        <p className={styles.meta}>
          <AccountIdentity directory={directory} code={task.account} />
          <span>Hạn {timeOfDay(deadline)} · {shortDate(deadline)}</span>
          {task.extended ? <span>Đã gia hạn</span> : null}
          {task.note ? <span className={styles.note}>{task.note}</span> : null}
        </p>
      </div>
      <div className={styles.when}>
        {urgency === "done" ? (
          <>
            <span className={styles.flag} data-urgency="done">{task.posted_at && Date.parse(task.posted_at) <= deadline.getTime() ? "Đúng hạn" : "Đăng trễ"}</span>
            {keepUntil && keepUntil > now ? <span className={styles.countdown}>Giữ video đến {timeOfDay(keepUntil)} · {shortDate(keepUntil)}</span> : null}
            {task.video_url && /^https?:\/\//i.test(task.video_url) ? <a className={styles.videoLink} href={task.video_url} target="_blank" rel="noreferrer">Mở video<ExternalLink size={14} aria-hidden="true" /></a> : null}
          </>
        ) : (
          <>
            <span className={styles.flag} data-urgency={urgency}>{URGENCY_LABELS[urgency]}</span>
            <span className={styles.countdown}><AlarmClock size={15} aria-hidden="true" />{countdownText(deadline, now)}</span>
          </>
        )}
      </div>
      <div className={styles.actions}>
        {writer ? (
          <>
            <SegmentedControl className={styles.status} aria-label={`Trạng thái của ${task.product_name}`}>
              {STATUSES.map((status) => (
                <button key={status} type="button" aria-pressed={task.status === status} disabled={busy} onClick={() => onStatus(task, status)}>{STATUS_LABELS[status]}</button>
              ))}
            </SegmentedControl>
            <Button tone="quiet" size="sm" className={styles.edit} aria-label={`Sửa ${task.product_name}`} onClick={() => onEdit(task)}><Pencil size={16} aria-hidden="true" /></Button>
          </>
        ) : <span className={styles.readOnly}>{STATUS_LABELS[task.status]}</span>}
      </div>
    </li>
  );
}

function DeadlineFields({ date, time, onDate, onTime, error }: { date: string; time: string; onDate: (value: string) => void; onTime: (value: string) => void; error?: string }) {
  return (
    <div className={styles.deadlineFields}>
      <Field label="Ngày hạn chót" error={error}>
        {({ id, describedBy, invalid }) => <TextInput id={id} type="date" required value={date} aria-describedby={describedBy} aria-invalid={invalid || undefined} onChange={(event) => onDate(event.target.value)} />}
      </Field>
      <Field label="Giờ hạn chót">
        {({ id }) => <TextInput id={id} type="time" required value={time} onChange={(event) => onTime(event.target.value)} />}
      </Field>
    </div>
  );
}

function AccountSelect({ value, onChange, accounts, directory }: { value: string; onChange: (value: string) => void; accounts: string[]; directory: AccountDirectory }) {
  return (
    <Field label="Tài khoản TikTok">
      {({ id }) => (
        <NativeSelect id={id} required value={value} onChange={(event) => onChange(event.target.value)}>
          {accounts.map((code) => <option key={code} value={code}>{directory.label(code)}</option>)}
        </NativeSelect>
      )}
    </Field>
  );
}

function AddSamplesDialog({ accounts, directory, defaultAccount, onClose, onCreated }: {
  accounts: string[];
  directory: AccountDirectory;
  defaultAccount: string;
  onClose: () => void;
  onCreated: (items: SampleTask[]) => void;
}) {
  const formId = useId();
  const [account, setAccount] = useState(defaultAccount);
  const [text, setText] = useState("");
  const [date, setDate] = useState(() => datePlusDays(new Date(), 14));
  const [time, setTime] = useState("23:59");
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const names = productNamesFromText(text);

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const deadline = deadlineFromInputs(date, time);
    if (!names.length) return setError("Nhập ít nhất một tên sản phẩm.");
    if (names.length > MAX_NAMES) return setError(`Mỗi lần thêm tối đa ${MAX_NAMES} sản phẩm.`);
    if (!deadline) return setError("Chọn ngày và giờ hạn chót.");
    setSaving(true);
    setError("");
    try {
      onCreated((await createSamples({ account, product_names: names, deadline_at: deadline, note })).items);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể thêm hàng mẫu."));
      setSaving(false);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title="Thêm hàng mẫu"
      description="Dán cả danh sách, mỗi dòng một sản phẩm; tất cả dùng chung tài khoản và hạn chót."
      footer={<>
        <Button onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>{names.length > 1 ? `Thêm ${integer.format(names.length)} sản phẩm` : "Thêm sản phẩm"}</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <AccountSelect value={account} onChange={setAccount} accounts={accounts} directory={directory} />
        <Field label="Tên sản phẩm" hint={`${integer.format(names.length)} sản phẩm · mỗi dòng một sản phẩm, tối đa ${MAX_NAMES}`}>
          {({ id, describedBy }) => <TextArea id={id} rows={5} value={text} aria-describedby={describedBy} placeholder={"Tên sản phẩm 1\nTên sản phẩm 2"} onChange={(event) => setText(event.target.value)} />}
        </Field>
        <DeadlineFields date={date} time={time} onDate={setDate} onTime={setTime} />
        <div className={styles.presets} role="group" aria-label="Đặt nhanh hạn chót tính từ hôm nay">
          {PRESET_DAYS.map((days) => (
            <button key={days} type="button" aria-pressed={date === datePlusDays(new Date(), days) && time === "23:59"} onClick={() => { setDate(datePlusDays(new Date(), days)); setTime("23:59"); }}>+{days} ngày</button>
          ))}
        </div>
        <Field label="Ghi chú" optional>
          {({ id }) => <TextInput id={id} value={note} maxLength={500} placeholder="Ví dụ: shop yêu cầu quay ngoài trời" onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}

function EditSampleDialog({ task, accounts, directory, onClose, onSaved, onDeleted }: {
  task: SampleTask;
  accounts: string[];
  directory: AccountDirectory;
  onClose: () => void;
  onSaved: (task: SampleTask) => void;
  onDeleted: (task: SampleTask) => void;
}) {
  const formId = useId();
  const initial = localInputs(new Date(task.deadline_at));
  const [name, setName] = useState(task.product_name);
  const [account, setAccount] = useState(accounts.includes(task.account) ? task.account : accounts[0] ?? task.account);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [extended, setExtended] = useState(task.extended);
  const [status, setStatus] = useState<SampleStatus>(task.status);
  const [videoUrl, setVideoUrl] = useState(task.video_url ?? "");
  const [note, setNote] = useState(task.note ?? "");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  function extend() {
    const deadline = new Date(deadlineFromInputs(date, time) ?? task.deadline_at);
    const next = localInputs(new Date(deadline.getFullYear(), deadline.getMonth(), deadline.getDate() + EXTENSION_DAYS, deadline.getHours(), deadline.getMinutes()));
    setDate(next.date);
    setTime(next.time);
    setExtended(true);
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const deadline = deadlineFromInputs(date, time);
    if (!name.trim()) return setError("Tên sản phẩm là bắt buộc.");
    if (!deadline) return setError("Chọn ngày và giờ hạn chót.");
    if (videoUrl.trim() && !/^https?:\/\//i.test(videoUrl.trim())) return setError("Link video phải bắt đầu bằng https://.");
    setSaving(true);
    setError("");
    try {
      onSaved(await updateSample(task.id, { product_name: name, account, deadline_at: deadline, extended, status, video_url: videoUrl.trim(), note: note.trim() }));
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu hàng mẫu."));
      setSaving(false);
    }
  }

  async function remove() {
    if (!confirmDelete) return setConfirmDelete(true);
    setSaving(true);
    try {
      await deleteSample(task.id);
      onDeleted(task);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể xoá hàng mẫu."));
      setSaving(false);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title="Sửa hàng mẫu"
      description={task.product_name}
      footer={<>
        <Button tone="danger" className={styles.deleteButton} leading={<Trash2 size={16} aria-hidden="true" />} onClick={() => void remove()} disabled={saving}>{confirmDelete ? "Bấm lần nữa để xoá" : "Xoá"}</Button>
        <Button onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>Lưu</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Tên sản phẩm">
          {({ id }) => <TextInput id={id} required maxLength={200} value={name} onChange={(event) => setName(event.target.value)} />}
        </Field>
        <AccountSelect value={account} onChange={setAccount} accounts={accounts} directory={directory} />
        <DeadlineFields date={date} time={time} onDate={setDate} onTime={setTime} />
        <div className={styles.extendRow}>
          <Button type="button" size="sm" leading={<CalendarPlus size={16} aria-hidden="true" />} onClick={extend}>Gia hạn +{EXTENSION_DAYS} ngày</Button>
          <span className={styles.subtle}>{extended ? "Đã gia hạn. TikTok thường chỉ cho gia hạn một lần." : "TikTok thường cho gia hạn một lần."}</span>
        </div>
        <Field label="Trạng thái">
          {({ id }) => (
            <NativeSelect id={id} value={status} onChange={(event) => setStatus(event.target.value as SampleStatus)}>
              {STATUSES.map((value) => <option key={value} value={value}>{STATUS_LABELS[value]}</option>)}
            </NativeSelect>
          )}
        </Field>
        <Field label="Link video đã đăng" optional>
          {({ id }) => <TextInput id={id} type="url" inputMode="url" maxLength={500} value={videoUrl} placeholder="https://www.tiktok.com/@kenh/video/..." onChange={(event) => setVideoUrl(event.target.value)} />}
        </Field>
        <Field label="Ghi chú" optional>
          {({ id }) => <TextInput id={id} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}
