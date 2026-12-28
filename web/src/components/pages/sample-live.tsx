"use client";

import { useEffect, useId, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import { AlarmClock, Check, Pin, Radio, ShieldCheck } from "lucide-react";
import { loadProductEarnings, sampleKeys, updateSample, whenHistoryLoaded } from "@/lib/api";
import type { SampleEdit } from "@/lib/sample-undo";
import type { AccountDirectory } from "@/lib/account-directory";
import { compactMoney, errorMessage, integer } from "@/lib/format";
import { allowLiveTimer, bagTime, clockText, LIVE_SESSION_KEY, metAt, startSession, storedSession, storeSession, togglePin, type LiveItem, type LiveSession, type Unpinned } from "@/lib/sample-live";
import { byPriority, countdownText, deadlineFromInputs, KEEP_LIVE_DAYS, LIVE_MIN_MINUTES, LIVE_URL, localInputs, viaLive, type SampleTask } from "@/lib/samples";
import { useApi } from "@/lib/use-api";
import { useNow } from "@/lib/use-now";
import { AccountIdentity } from "@/components/account-identity";
import { AppDialog, Button, Field, NativeSelect, SegmentedControl, TextInput, showFault } from "@/components/ui-system";
import { DateTimePicker } from "./sample-date-picker";
import styles from "./samples.module.css";

/** Where the samples of one LIVE ended up: `failed` ones stay open. `ended`: the timed session that is over with it. */
export type LiveReturn = { done: SampleEdit[]; failed: SampleTask[]; reason: unknown; ended?: LiveSession };

/** Each is saved on its own, so one refused write does not cost the others. */
async function returnOnLive(list: { task: SampleTask; at: number }[]): Promise<LiveReturn> {
  const saved = await Promise.allSettled(list.map(({ task, at }) => updateSample(task.id, { status: "posted", posted_at: new Date(at).toISOString(), video_url: LIVE_URL })));
  const result: LiveReturn = { done: [], failed: [], reason: null };
  saved.forEach((outcome, index) => {
    if (outcome.status === "fulfilled") {
      result.done.push({ before: list[index].task, after: outcome.value });
    } else {
      result.failed.push(list[index].task);
      result.reason = outcome.reason;
    }
  });
  return result;
}

/** How a sample is, or will be, returned. */
export function MethodSwitch({ label, live, onLive }: { label: string; live: boolean; onLive: (live: boolean) => void }) {
  const id = useId();
  return (
    <div className={styles.method}>
      <span id={id} className={styles.methodLabel}>{label}</span>
      <SegmentedControl aria-labelledby={id}>
        <button type="button" aria-pressed={!live} onClick={() => onLive(false)}>Video</button>
        <button type="button" aria-pressed={live} onClick={() => onLive(true)}>Livestream</button>
      </SegmentedControl>
    </div>
  );
}

export function LiveRule() {
  return (
    <p className={styles.liveRule}>
      <ShieldCheck size={18} aria-hidden="true" />
      <span>TikTok tính ngay khi sản phẩm nằm trong giỏ LIVE từ {LIVE_MIN_MINUTES} phút và được ghim ít nhất một lần trong phiên. Không phải giữ {KEEP_LIVE_DAYS} ngày như video.</span>
    </p>
  );
}

/** Not the end of the LIVE: one that runs past the deadline still returned the sample in time. */
export const MET_LEGEND = "Đủ điều kiện lúc";
export const MetHint = () => <p className={styles.subtle}>Là lúc sản phẩm đủ {LIVE_MIN_MINUTES} phút trong giỏ và đã được ghim. Không nhớ rõ thì chọn giờ LIVE kết thúc.</p>;

export function useLiveSession() {
  const [session, setSession] = useState(storedSession);
  // Another tab may pin a sample, add one or end the LIVE.
  useEffect(() => {
    const sync = (event: StorageEvent) => { if (event.key === LIVE_SESSION_KEY) setSession(storedSession()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, []);
  return [session, (next: LiveSession | null) => { storeSession(next); setSession(next); }] as const;
}

/** One LIVE returns many samples of one account: either it is over and they are saved now, or it runs and is timed. */
export function LiveDialog({ items, directory, defaultAccount, canStart, now, onClose, onStart, onReturned }: {
  /** Open samples, at least one. */
  items: readonly SampleTask[];
  directory: AccountDirectory;
  defaultAccount: string;
  /** False while a LIVE is already being timed. */
  canStart: boolean;
  now: Date;
  onClose: () => void;
  onStart: (session: LiveSession) => void;
  onReturned: (result: LiveReturn) => void;
}) {
  const formId = useId();
  const open = [...items].sort(byPriority);
  const accounts = [...new Set(open.map((task) => task.account))];
  const planned = (code: string) => new Set(open.filter((task) => task.account === code && viaLive(task)).map((task) => task.id));
  const [account, setAccount] = useState(() => (accounts.includes(defaultAccount) ? defaultAccount : (open.find(viaLive) ?? open[0]).account));
  const [picked, setPicked] = useState<ReadonlySet<number>>(() => planned(account));
  const [running, setRunning] = useState(false);
  const [end, setEnd] = useState(() => localInputs(now));
  const [error, setError] = useState("");
  const [pickError, setPickError] = useState("");
  const [timeError, setTimeError] = useState("");
  const [saving, setSaving] = useState(false);
  const mine = open.filter((task) => task.account === account);
  const chosen = mine.filter((task) => picked.has(task.id));
  const all = chosen.length === mine.length;
  // What goes into the basket is worth knowing per product. An extra: an error and nothing found both show nothing.
  const asked = open.map(({ id, account, product_name }) => ({ id, account, product_name }));
  const { data: earned } = useApi<Record<number, number>>(
    `product-earnings:${JSON.stringify(asked)}`,
    async () => { await whenHistoryLoaded(); return loadProductEarnings(asked); },
    "",
    { keepScope: "product-earnings" },
  );

  function toggle(id: number) {
    setPickError("");
    setPicked((current) => {
      const next = new Set(current);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const nonePicked = chosen.length ? "" : "Chọn ít nhất một mẫu.";
    const endedAt = deadlineFromInputs(end.date, end.time);
    const wrongTime = running ? "" : !endedAt ? "Chọn ngày và giờ mẫu đủ điều kiện." : Date.parse(endedAt) > now.getTime() + 5 * 60_000 ? "Giờ đủ điều kiện không được ở tương lai." : "";
    setPickError(nonePicked);
    setTimeError(wrongTime);
    if (nonePicked || wrongTime) {
      setError("");
      return showFault(formId);
    }
    setSaving(true);
    setError("");
    try {
      if (!running) return onReturned(await returnOnLive(chosen.map((task) => ({ task, at: Date.parse(endedAt!) }))));
      const keyOf = await sampleKeys();
      onStart(startSession(account, chosen.flatMap((task) => keyOf(task.id) ?? [])));
      void allowLiveTimer();
    } catch (reason) {
      setError(errorMessage(reason, "Không thể bắt đầu tính giờ."));
      setSaving(false);
      showFault(formId);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(shown) => { if (!shown && !saving) onClose(); }}
      title="Trả mẫu bằng LIVE"
      description="Một phiên LIVE trả được nhiều mẫu của cùng một tài khoản."
      className={styles.wideDialog}
      footer={<>
        <Button disabled={saving} onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>
          {running ? "Bắt đầu tính giờ" : "Lưu"}{chosen.length ? ` ${integer.format(chosen.length)} mẫu` : ""}
        </Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        {canStart ? (
          <SegmentedControl className={styles.liveMode} aria-label="Phiên LIVE">
            <button type="button" aria-pressed={!running} onClick={() => setRunning(false)}>LIVE đã xong</button>
            <button type="button" aria-pressed={running} onClick={() => setRunning(true)}>Đang LIVE, tính giờ</button>
          </SegmentedControl>
        ) : null}
        <LiveRule />
        <Field label="Tài khoản LIVE">
          {({ id }) => (
            <NativeSelect id={id} value={account} onChange={(event) => { setAccount(event.target.value); setPicked(planned(event.target.value)); setPickError(""); }}>
              {accounts.map((code) => <option key={code} value={code}>{markedLabel(directory, code)}</option>)}
            </NativeSelect>
          )}
        </Field>
        <fieldset className={styles.pickSamples} data-invalid={pickError ? true : undefined}>
          <legend>{running ? "Mẫu có trong giỏ LIVE" : "Mẫu đã đủ điều kiện trong phiên"}</legend>
          {pickError ? <p id={`${formId}-pick`} className={styles.fieldError} role="alert">{pickError}</p> : null}
          {mine.length > 1 ? <label className={styles.pickAll}><input type="checkbox" checked={all} onChange={() => { setPickError(""); setPicked(all ? new Set() : new Set(mine.map((task) => task.id))); }} />Chọn tất cả {integer.format(mine.length)} mẫu</label> : null}
          <ul>
            {mine.map((task, index) => (
              <li key={task.id}>
                <label>
                  <input type="checkbox" checked={picked.has(task.id)} onChange={() => toggle(task.id)} aria-invalid={pickError && !index ? true : undefined} aria-describedby={pickError && !index ? `${formId}-pick` : undefined} />
                  <span>{task.product_name}<small>{countdownText(new Date(task.deadline_at), now)}{viaLive(task) ? " · chờ LIVE" : ""}{earned?.[task.id] ? ` · hoa hồng ${compactMoney(earned[task.id])} (gồm đang chờ)` : ""}</small></span>
                </label>
              </li>
            ))}
          </ul>
        </fieldset>
        {running
          ? <p className={styles.subtle}>Đồng hồ chạy trên trang này cho từng mẫu. Ghim sản phẩm trên LIVE rồi bấm “Ghim xong”; mẫu đủ {LIVE_MIN_MINUTES} phút và đã ghim tự chuyển sang Đã đáp ứng tiêu chí, rồi được lưu khi bạn kết thúc phiên.</p>
          : <>
            <DateTimePicker legend={MET_LEGEND} mode="posted" date={end.date} time={end.time} onDate={(date) => { setTimeError(""); setEnd((current) => ({ ...current, date })); }} onTime={(time) => { setTimeError(""); setEnd((current) => ({ ...current, time })); }} now={now} max={now} error={timeError} />
            <MetHint />
          </>}
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}

type Row = { task: SampleTask; key: string; item: LiveItem };

/** The account's label with the archived mark before its code, where a narrow select still shows it. */
function markedLabel(directory: AccountDirectory, code: string) {
  const { displayName, inline, archived } = directory.get(code);
  return archived ? `${displayName} (đã lưu trữ)${inline.slice(displayName.length)}` : inline;
}

/** A LIVE left running by mistake stops holding the screen this long after it started. */
const AWAKE_LIMIT_MS = 6 * 3_600_000;

/** The screen stays on while mounted. The browser drops the lock when the page is hidden, so it is taken again on return. */
function useScreenAwake(startedAt: number) {
  useEffect(() => {
    const wakeLock = typeof navigator === "undefined" ? undefined : navigator.wakeLock;
    if (!wakeLock) return;
    const until = startedAt + AWAKE_LIMIT_MS;
    let over = false;
    let asking = false;
    let lock: WakeLockSentinel | null = null;
    const take = async () => {
      if (asking || Date.now() >= until || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      asking = true;
      try {
        lock = await wakeLock.request("screen");
        if (over) await lock.release();
      } catch {
        // Refused (battery saver): the LIVE is timed all the same.
      }
      asking = false;
    };
    void take();
    const limit = window.setTimeout(() => void lock?.release().catch(() => undefined), Math.max(0, until - Date.now()));
    document.addEventListener("visibilitychange", take);
    return () => {
      over = true;
      window.clearTimeout(limit);
      document.removeEventListener("visibilitychange", take);
      void lock?.release().catch(() => undefined);
    };
  }, [startedAt]);
}

/** The LIVE running now, on top of the page: ten minutes in the bag and one pin per sample, then all are saved at once. */
export function LiveSessionCard({ session, items, directory, onChange, onReturned }: {
  session: LiveSession;
  items: readonly SampleTask[];
  directory: AccountDirectory;
  onChange: (session: LiveSession | null) => void;
  onReturned: (result: LiveReturn) => void;
}) {
  const now = useNow(1000);
  const [keyOf, setKeyOf] = useState<((id: number) => string | undefined) | null>(null);
  const [ending, setEnding] = useState(false);
  const unpinned = useRef<Record<string, Unpinned>>({});
  useScreenAwake(session.started_at);
  useEffect(() => {
    let active = true;
    sampleKeys().then((find) => { if (active) setKeyOf(() => find); }, () => undefined);
    return () => { active = false; };
  }, []);
  if (!keyOf) return null;

  const open = items.filter((task) => task.account === session.account && task.status !== "posted").sort(byPriority);
  const rows: Row[] = [];
  const rest: { task: SampleTask; key: string }[] = [];
  for (const task of open) {
    const key = keyOf(task.id) ?? "";
    if (session.items[key]) rows.push({ task, key, item: session.items[key] });
    else rest.push({ task, key });
  }
  const met = rows.filter(({ item }) => metAt(item, now.getTime()) !== null);
  // The minutes are up but the pin is missing: the one thing left to do before the LIVE ends.
  const waiting = rows.filter(({ item }) => item.pinned_at === null && !bagTime(item, now.getTime()).leftMs);
  const put = (key: string, item: LiveItem) => onChange({ ...session, items: { ...session.items, [key]: item } });

  return (
    <section className={styles.live} aria-labelledby="live-heading">
      <div className={styles.liveTop}>
        <h3><span className={styles.liveDot} aria-hidden="true" /><span id="live-heading">Đang LIVE</span><span className={styles.liveClock} role="timer">{clockText(now.getTime() - session.started_at)}</span></h3>
        <AccountIdentity directory={directory} code={session.account} markArchived />
        <Button tone="primary" onClick={() => setEnding(true)}>Kết thúc LIVE</Button>
      </div>
      <p className={styles.subtle}>{rows.length ? `${integer.format(met.length)}/${integer.format(rows.length)} mẫu đã đáp ứng tiêu chí. Ghim sản phẩm trên LIVE rồi bấm “Ghim xong”.` : "Không còn mẫu nào chờ trả trong phiên này."}</p>
      <p className="sr-only" role="status">{[
        met.length ? `Đã đáp ứng tiêu chí: ${met.map(({ task }) => task.product_name).join(", ")}.` : "",
        waiting.length ? `Đủ ${LIVE_MIN_MINUTES} phút, còn thiếu ghim: ${waiting.map(({ task }) => task.product_name).join(", ")}.` : "",
      ].filter(Boolean).join(" ")}</p>
      {rows.length ? (
        <ul className={styles.liveList}>
          {rows.map(({ task, key, item }) => {
            const { progress, leftMs } = bagTime(item, now.getTime());
            const done = metAt(item, now.getTime()) !== null;
            return (
              <li key={key} data-met={done || undefined} data-full={!leftMs || undefined}>
                <div className={styles.liveName}>
                  <strong>{task.product_name}</strong>
                  <small><AlarmClock size={13} aria-hidden="true" />{countdownText(new Date(task.deadline_at), now)}</small>
                </div>
                <div className={styles.liveBag}>
                  {done
                    ? <span className={styles.liveMet}><ShieldCheck size={16} aria-hidden="true" />Đã đáp ứng tiêu chí</span>
                    : <span>{leftMs ? `Trong giỏ, còn ${clockText(leftMs + 999)}` : `Đủ ${LIVE_MIN_MINUTES} phút, còn thiếu ghim`}</span>}
                  <span className={styles.liveTrack} role="progressbar" aria-label={`Phút trong giỏ LIVE của ${task.product_name}`} aria-valuemin={0} aria-valuemax={LIVE_MIN_MINUTES} aria-valuenow={Math.floor(progress * LIVE_MIN_MINUTES)}><span style={{ transform: `scaleX(${progress})` }} /></span>
                </div>
                <button type="button" className={styles.pin} data-pinned={item.pinned_at !== null || undefined} aria-label={item.pinned_at !== null ? `Đã ghim ${task.product_name}, bấm để bỏ ghim` : `Ghim xong ${task.product_name}`} onClick={() => {
                  const next = togglePin(item, unpinned.current[key]);
                  if (next.unpinned) unpinned.current[key] = next.unpinned;
                  put(key, next.item);
                }}>{item.pinned_at !== null ? <><Check size={16} aria-hidden="true" />Đã ghim</> : <><Pin size={16} aria-hidden="true" />Ghim xong</>}</button>
              </li>
            );
          })}
        </ul>
      ) : null}
      {rest.length ? (
        <Field label="Thêm mẫu vào giỏ LIVE">
          {({ id }) => (
            <NativeSelect id={id} value="" onChange={(event) => { if (event.target.value) put(event.target.value, { added_at: Date.now(), pinned_at: null }); }}>
              <option value="">Chọn mẫu, giờ tính từ lúc thêm…</option>
              {rest.map(({ task, key }) => <option key={key} value={key}>{task.product_name}</option>)}
            </NativeSelect>
          )}
        </Field>
      ) : null}
      {ending ? <EndLiveDialog startedAt={session.started_at} rows={rows} onClose={() => setEnding(false)} onDiscard={() => {
        onChange(null);
        onReturned({ done: [], failed: [], reason: null, ended: session });
      }} onReturned={(result) => {
        // What could not be saved keeps its minutes and its pin for the next try.
        if (result.failed.length) {
          setEnding(false);
          return onReturned(result);
        }
        onChange(null);
        onReturned({ ...result, ended: session });
      }} /> : null}
    </section>
  );
}

function EndLiveDialog({ startedAt, rows, onClose, onDiscard, onReturned }: {
  startedAt: number;
  rows: Row[];
  onClose: () => void;
  onDiscard: () => void;
  onReturned: (result: LiveReturn) => void;
}) {
  const formId = useId();
  const [opened] = useState(() => Date.now());
  const ran = Math.max(1, Math.floor((opened - startedAt) / 60_000));
  const [minutes, setMinutes] = useState(String(ran));
  const [saving, setSaving] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const length = Number(minutes);
  const valid = Number.isInteger(length) && length >= 1 && length <= ran;
  // The LIVE often ended some time before anybody came back here to say so.
  const end = length === ran ? opened : startedAt + length * 60_000;
  const met = rows.flatMap(({ task, item }) => { const at = metAt(item, end); return at === null ? [] : [{ task, at }]; });
  const short = rows.filter(({ item }) => metAt(item, end) === null);

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    if (!valid) return;
    setSaving(true);
    onReturned(await returnOnLive(met));
  }

  return (
    <AppDialog
      open
      onOpenChange={(shown) => { if (!shown && !saving) onClose(); }}
      title="Kết thúc LIVE"
      description="Mẫu đủ điều kiện được lưu ngay, mẫu chưa đủ vẫn chờ trả."
      footer={confirmDiscard ? <>
        {/* Not on the button just pressed: a double click must not discard. */}
        <strong className={styles.deleteButton} role="status">Bỏ giờ và ghim của phiên này?</strong>
        <Button key="keep" autoFocus onClick={() => setConfirmDiscard(false)}>Giữ lại</Button>
        <Button key="discard" tone="danger" onClick={onDiscard}>Bỏ hẳn</Button>
      </> : <>
        <Button tone="quiet" className={styles.deleteButton} disabled={saving} onClick={() => setConfirmDiscard(true)}>Bỏ phiên</Button>
        <Button disabled={saving} onClick={onClose}>LIVE tiếp</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving} disabled={!valid}>{met.length ? `Lưu ${integer.format(met.length)} mẫu` : "Kết thúc"}</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <Field label="LIVE đã chạy (phút)" hint="Sửa lại nếu LIVE đã tắt trước đó." error={valid ? undefined : `Nhập số phút từ 1 đến ${integer.format(ran)}.`}>
          {({ id, describedBy, invalid }) => <TextInput id={id} type="number" inputMode="numeric" min={1} max={ran} value={minutes} aria-describedby={describedBy} aria-invalid={invalid} onChange={(event) => setMinutes(event.target.value)} />}
        </Field>
        <EndList icon={<ShieldCheck size={16} aria-hidden="true" />} title="Chuyển sang Đã đáp ứng tiêu chí" tone="done" names={met.map(({ task }) => task.product_name)} />
        <EndList icon={<Radio size={16} aria-hidden="true" />} title="Chưa đủ, vẫn chờ trả" names={short.map(({ task, item }) => `${task.product_name}: ${[item.pinned_at === null ? "chưa ghim" : "", bagTime(item, end).leftMs ? `chưa đủ ${LIVE_MIN_MINUTES} phút` : ""].filter(Boolean).join(", ")}`)} />
      </form>
    </AppDialog>
  );
}

function EndList({ icon, title, tone, names }: { icon: ReactNode; title: string; tone?: string; names: string[] }) {
  if (!names.length) return null;
  return (
    <section className={styles.endList} data-urgency={tone}>
      <h3>{icon}{title} ({integer.format(names.length)})</h3>
      <ul>{names.map((name, index) => <li key={index}>{name}</li>)}</ul>
    </section>
  );
}
