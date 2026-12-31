"use client";

import { useEffect, useId, useMemo, useRef, useState, type SyntheticEvent } from "react";
import Link from "next/link";
import { useNow } from "@/lib/use-now";
import { dropSample, fetchSamples, upsertSamples, useSampleList } from "@/lib/sample-store";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { AlarmClock, CalendarPlus, Check, ChevronDown, Clapperboard, ExternalLink, Flame, OctagonAlert, PackageOpen, Pencil, Plus, Radio, Search, ShieldCheck, Trash2, Undo2, X } from "lucide-react";
import { createSamples, deleteSample, loadLikelyReturns, loadSampleEarnings, loadSampleShops, loadVideoLife, restoreSample, sampleKeys, updateSample, whenHistoryLoaded, type CurrentUser, type LikelyReturn, type SampleShop, type VideoEarnings, type VideoLife } from "@/lib/api";
import { sampleResults, videoOf } from "@/lib/sample-results";
import { changedSince, hasChanges, undoFields, type SampleChange } from "@/lib/sample-undo";
import { videoPostedAt } from "@/lib/engine/video-date";
import { moveItem, storedSession, type LiveSession } from "@/lib/sample-live";
import { DAYPARTS } from "@/lib/posting-time";
import { useApi } from "@/lib/use-api";
import { useQueryState } from "@/lib/use-query-state";
import {
  matchesSearch,
  EXTENSION_DAYS,
  KEEP_LIVE_DAYS,
  LIVE_URL,
  SAMPLE_DAYS,
  STAGE_LABELS,
  URGENCY_LABELS,
  accountPriorities,
  byPriority,
  stillPostable,
  countdownText,
  deadlineFromInputs,
  groupOpenSamples,
  keepState,
  LATE_POST_DAYS,
  latePostText,
  lateByMs,
  RESTRICT_MIN_SAMPLES,
  localInputs,
  onTimeStats,
  openCountByDay,
  productNamesFromText,
  requiredDailyPace,
  returnWindow,
  sampleStage,
  sampleUrgency,
  videoContentId,
  shortDate,
  spanText,
  timeOfDay,
  urgencyCounts,
  tiktokVideoUrl,
  viaLive,
  type AccountPriority,
  type SampleTask,
  type SampleUrgency,
} from "@/lib/samples";
import { errorMessage, formatMoney, integer } from "@/lib/format";
import { canWrite, isOwner } from "@/components/ui";
import { AccountIdentity } from "@/components/account-identity";
import { AppDialog, Button, EmptyState, ErrorState, Field, LoadingState, NativeSelect, TextArea, TextInput, showFault } from "@/components/ui-system";
import type { AccountDirectory } from "@/lib/account-directory";
import { DateTimePicker } from "./sample-date-picker";
import { LiveDialog, LiveRule, LiveSessionCard, MET_LEGEND, MetHint, MethodSwitch, useLiveSession, type LiveReturn } from "./sample-live";
import { SampleCheckList } from "./sample-check";
import { SampleReminders } from "./sample-reminders";
import styles from "./samples.module.css";

type Filter = "open" | SampleUrgency;
/** `undo`: the steps the message tells about. */
type Message = { tone: "success" | "danger"; text: string; undo?: SampleChange[]; /** The LIVE session the step ended. */ ended?: LiveSession };

const FILTERS: Filter[] = ["open", "overdue", "urgent", "soon", "later", "done"];
const FILTER_LABELS: Record<Filter, string> = { ...URGENCY_LABELS, open: "Chưa trả" };
const MAX_NAMES = 100;
const LEGEND = "Tự xếp theo hạn gần nhất · đỏ: còn ≤ 3 ngày · vàng: còn 4–5 ngày · tính theo ngày trên lịch.";
const isWebUrl = (value: string | null) => Boolean(value && /^https?:\/\//i.test(value));

export function SamplesPage({ user, accounts, directory }: { user: CurrentUser; accounts: string[]; directory: AccountDirectory }) {
  const writer = canWrite(user);
  const now = useNow();
  // The shared list, which another device's changes reach too; a private copy would keep showing, and publish back, the old one.
  const items = useSampleList();
  const [loadError, setLoadError] = useState("");
  const [message, setMessage] = useState<Message | null>(null);
  const [filter, setFilter] = useQueryState("filter", FILTERS);
  const searchParams = useSearchParams();
  // The dashboard's sample alert opens this page with ?account= when it is scoped to one account.
  const [account, setAccount] = useState(() => {
    const asked = searchParams.get("account") ?? "";
    return accounts.includes(asked) ? asked : "";
  });
  const [query, setQuery] = useState("");
  // The command palette opens this page with ?new=1; closing the dialog drops the flag so the action works again here.
  const askedToAdd = searchParams.get("new") === "1";
  const router = useRouter();
  const pathname = usePathname();
  const [addingState, setAdding] = useState(false);
  const adding = addingState || (askedToAdd && writer && accounts.length > 0);
  const closeAdding = () => {
    setAdding(false);
    if (askedToAdd) router.replace(pathname, { scroll: false });
  };
  // Kept here, not in the dialog: Esc or a tap beside it must not cost a pasted list.
  const [unsavedNames, setUnsavedNames] = useState("");
  const [editing, setEditing] = useState<SampleTask | null>(null);
  const [posting, setPosting] = useState<SampleTask | null>(null);
  const [found, setFound] = useState<LikelyReturn>();
  const post = (task: SampleTask, likelyReturn?: LikelyReturn) => { setFound(likelyReturn); setPosting(task); };
  const [returningLive, setReturningLive] = useState(false);
  const [live, setLive] = useLiveSession();
  const [undoing, setUndoing] = useState(false);
  const messageRef = useRef<HTMLParagraphElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  // The control that led to the message is often gone with it; a closed dialog looks for its own first.
  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => { if (document.activeElement === document.body) messageRef.current?.focus({ preventScroll: true }); }, 50);
    return () => clearTimeout(timer);
  }, [message]);

  // Only videos with a full link can be matched.
  const videos = [...new Set((items ?? []).flatMap((task) => videoOf(task) ?? []))].sort();
  const { data: earnings, error: earningsError, stale: earningsStale, retry: retryEarnings } = useApi<Record<string, VideoEarnings>>(
    `sample-earnings:${videos.join()}`,
    () => (videos.length ? loadSampleEarnings(videos) : Promise.resolve({})),
    "Không thể tải hoa hồng của video.",
    { keepScope: "sample-earnings" },
  );
  const [asked, used] = useMemo(() => {
    const all = writer ? items ?? [] : [];
    return [
      all.filter((task) => task.status !== "posted").map((task) => ({ id: task.id, account: task.account, product_name: task.product_name, ...returnWindow(task, all) })),
      all.filter((task) => task.status === "posted").flatMap((task) => videoOf(task) ?? []).sort(),
    ];
  }, [items, writer]);
  // An extra like the posting time: nothing found and an error both show nothing.
  const { data: likely, stale: likelyStale } = useApi<Record<number, LikelyReturn>>(
    `likely-returns:${JSON.stringify([asked, used])}`,
    async () => {
      if (!asked.length) return {};
      await whenHistoryLoaded();
      return loadLikelyReturns(asked, used);
    },
    "",
    { keepScope: "likely-returns" },
  );

  const [loadAttempt, setLoadAttempt] = useState(0);
  useEffect(() => {
    let active = true;
    // Shared with the nav badge, which asks for the same list as this page opens.
    fetchSamples().then(
      () => { if (active) setLoadError(""); },
      (reason) => { if (active) setLoadError(errorMessage(reason, "Không thể tải danh sách hàng mẫu.")); },
    );
    return () => { active = false; };
  }, [loadAttempt]);

  const scoped = useMemo(
    () => (items ?? []).filter((task) => (!account || task.account === account) && matchesSearch(task, query)),
    [account, items, query],
  );
  const counts = urgencyCounts(scoped, now);
  const open = scoped.filter((task) => task.status !== "posted").sort(byPriority);
  const visibleOpen = filter === "open" ? open : filter === "done" ? [] : open.filter((task) => sampleUrgency(task, now) === filter);
  const groups = groupOpenSamples(visibleOpen, now);
  const posted = scoped.filter((task) => task.status === "posted").sort((a, b) => Date.parse(b.posted_at ?? "") - Date.parse(a.posted_at ?? ""));
  const keeping = posted.filter((task) => sampleStage(task, now) === "keeping");
  const finished = posted.filter((task) => sampleStage(task, now) === "met");
  const busyDays = useMemo(() => openCountByDay(items ?? []), [items]);
  // Judged on every sample of the account: a search must not hide its posted videos and raise a false alarm.
  const riskyAccounts = new Set(accountPriorities(items ?? [], now).filter((entry) => entry.atRisk).map((entry) => entry.account));
  const narrowed = Boolean(account || query.trim());
  const filterCount = (key: Filter) => (key === "open" ? open.length : counts[key]);
  const resetFilters = () => { setFilter("open"); setAccount(""); setQuery(""); };

  if (loadError && items === null) {
    return <ErrorState title="Không tải được hàng mẫu" description={loadError} action={<Button onClick={() => setLoadAttempt((value) => value + 1)}>Thử lại</Button>} />;
  }
  if (items === null) return <LoadingState label="Đang tải hàng mẫu…" />;

  const unreturned = items.filter((task) => task.status !== "posted");

  /** The sample as it is now, not as it was when a dialog opened: what another device saved since is no part of this step. */
  const listed = (task: SampleTask) => items?.find(({ id }) => id === task.id) ?? task;

  function onLiveReturned({ done, failed, reason, ended }: LiveReturn) {
    upsertSamples(done.map(({ after }) => after));
    setReturningLive(false);
    const saved = done.length ? `${done.length === 1 ? done[0].after.product_name : `${integer.format(done.length)} mẫu`}: đã đáp ứng tiêu chí qua LIVE.` : "";
    if (failed.length) setMessage({ tone: "danger", text: `${saved} Chưa lưu được ${failed.map((task) => task.product_name).join(", ")}: ${errorMessage(reason, "hãy thử lại.")}`.trim(), undo: done });
    else setMessage(saved || ended ? { tone: "success", text: saved || "Đã kết thúc phiên LIVE.", undo: done, ended } : null);
  }

  async function undoOne(change: SampleChange) {
    if (!change.after) {
      const restored = await restoreSample(change.before);
      const keyOf = await sampleKeys();
      // Read now, not from the render: a session ended meanwhile is gone, and another one in the same undo already moved.
      const running = storedSession();
      const moved = running && moveItem(running, keyOf(change.before.id), keyOf(restored.id));
      if (moved) setLive(moved);
      upsertSamples([restored]);
    } else if (!change.before) {
      await deleteSample(change.after.id);
      dropSample(change.after.id);
    } else upsertSamples([await updateSample(change.before.id, undoFields(change))]);
  }

  async function undo(shown: Message) {
    const { undo: changes = [], ended } = shown;
    const resumed = Boolean(ended && !live);
    if (ended && resumed) setLive(ended);
    setUndoing(true);
    const nameOf = (change: SampleChange) => (change.before ?? change.after)!.product_name;
    const undoable = changes.filter((change) => !changedSince(change, items?.find((task) => task.id === change.after?.id)));
    const kept = changes.length - undoable.length;
    const undone = await Promise.allSettled(undoable.map(undoOne));
    const left = undoable.filter((_, index) => undone[index].status === "rejected");
    const reason = undone.find((outcome) => outcome.status === "rejected")?.reason;
    const back = undoable.length - left.length;
    const result: Message = {
      tone: left.length || kept ? "danger" : "success",
      text: [
        back ? `Đã hoàn tác ${changes.length === 1 ? nameOf(changes[0]) : `${integer.format(back)} mẫu`}.` : "",
        left.length ? `Chưa hoàn tác được ${left.map(nameOf).join(", ")}: ${errorMessage(reason, "hãy thử lại.")}` : "",
        kept ? `${integer.format(kept)} mẫu đã được sửa sau đó nên giữ nguyên.` : "",
        ended ? (resumed ? "Phiên LIVE chạy tiếp." : "Đang có phiên LIVE khác nên không mở lại phiên cũ.") : "",
      ].filter(Boolean).join(" "),
      undo: left,
    };
    // A step taken while this ran has its own undo in the message; only a failure may replace that.
    setMessage((current) => (current === shown || left.length ? result : current));
    setUndoing(false);
  }

  const addButton = writer && accounts.length ? (
    <Button tone="primary" leading={<Plus size={16} aria-hidden="true" />} onClick={() => setAdding(true)}>Thêm hàng mẫu</Button>
  ) : null;
  const rowProps = { earnings, earningsStale, likely, likelyStale, now, directory, writer, onPost: post, onEdit: setEditing };

  return (
    <section className={styles.page} aria-labelledby="samples-heading">
      <div className={styles.heading}>
        <div>
          <h2 id="samples-heading" ref={headingRef} tabIndex={-1}>Hàng mẫu cần trả</h2>
          <p className={styles.subtle}>{LEGEND}</p>
        </div>
        {writer ? (
          <div className={styles.headingActions}>
            {unreturned.length ? <Button leading={<Radio size={16} aria-hidden="true" />} onClick={() => setReturningLive(true)}>Trả bằng LIVE</Button> : null}
            {addButton}
          </div>
        ) : <span className={styles.readOnly}>Chỉ xem</span>}
      </div>

      {message ? (
        <p ref={messageRef} tabIndex={-1} className={`${styles.message} ${styles.saved}`} data-tone={message.tone} role={message.tone === "danger" ? "alert" : "status"}>
          <span>{message.text}</span>
          {message.undo?.length || message.ended ? <Button size="sm" leading={<Undo2 size={16} aria-hidden="true" />} loading={undoing} onClick={() => void undo(message)}>Hoàn tác</Button> : null}
          <button type="button" className={styles.savedClose} aria-label="Đóng thông báo" onClick={() => { setMessage(null); headingRef.current?.focus({ preventScroll: true }); }}><X size={18} aria-hidden="true" /></button>
        </p>
      ) : null}

      {live && writer ? <LiveSessionCard key={live.started_at} session={live} items={items} directory={directory} onChange={setLive} onReturned={onLiveReturned} /> : null}

      {earningsError ? <p className={styles.message} role="status">{earningsError} <Button tone="quiet" onClick={retryEarnings}>Thử lại</Button></p> : null}

      {items.length === 0 ? (
        <>
          <EmptyState
            icon={PackageOpen}
            title="Chưa có hàng mẫu nào"
            description={accounts.length
              ? "Thêm sản phẩm mẫu và hạn chót trả mẫu. Dán cả danh sách, mỗi dòng một sản phẩm."
              : isOwner(user) ? "Tạo tài khoản TikTok trước, rồi thêm hàng mẫu cho từng tài khoản." : "Liên hệ chủ sở hữu để được cấp tài khoản, rồi thêm hàng mẫu."}
            action={!accounts.length && isOwner(user) ? <Link className="button-link" href="/accounts">Tạo tài khoản đầu tiên</Link> : addButton}
          />
          <SampleReminders items={items} />
        </>
      ) : (
        <>
          <FocusPanel
            open={open}
            keeping={keeping.length}
            pace={requiredDailyPace(open, now)}
            onTime={onTimeStats(scoped)}
            priorities={accountPriorities(scoped, now).map((entry) => ({ ...entry, atRisk: riskyAccounts.has(entry.account) }))}
            // The same videos as the nav badge and the dashboard alert: what can still be posted.
            counts={urgencyCounts(scoped.filter((task) => stillPostable(task, now)), now)}
            selectedAccount={account}
            onAccount={(code) => { setAccount((current) => (current === code ? "" : code)); setFilter("open"); }}
            onPost={writer ? post : undefined}
            now={now}
            directory={directory}
          />

          <SampleReminders items={items}>
            <div className={styles.summary} role="group" aria-label="Lọc theo hạn chót">
              {FILTERS.map((key) => (
                <button key={key} type="button" className={styles.chip} data-urgency={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                  <span>{FILTER_LABELS[key]}</span>
                  <strong>{integer.format(filterCount(key))}</strong>
                </button>
              ))}
            </div>

            <div className={styles.toolbar}>
              <Field label="Tài khoản">
                {({ id }) => (
                  <NativeSelect id={id} value={account} onChange={(event) => setAccount(event.target.value)}>
                    <option value="">Tất cả</option>
                    {accounts.map((code) => <option key={code} value={code}>{directory.label(code)}</option>)}
                  </NativeSelect>
                )}
              </Field>
              <Field label="Tìm sản phẩm" className={styles.search}>
                {({ id }) => (
                  <span className={styles.searchWrap}>
                    <Search size={16} aria-hidden="true" />
                    <TextInput id={id} type="search" value={query} placeholder="Tên, ghi chú" onChange={(event) => setQuery(event.target.value)} />
                  </span>
                )}
              </Field>
            </div>

            {filter === "done" && posted.length === 0 ? (
              <EmptyState icon={Clapperboard} title="Chưa có mẫu nào đã trả" description={"Bấm \"Đã trả\" trên một sản phẩm khi video đã lên sóng hoặc LIVE đã đủ điều kiện."} />
            ) : null}

            {filter !== "done" && groups.length === 0 ? (
              <EmptyState
                icon={Clapperboard}
                title={open.length ? "Không có hàng mẫu ở mức hạn này" : narrowed ? "Không có hàng mẫu khớp bộ lọc" : "Đã trả hết mẫu"}
                description={open.length ? "Chọn \"Chưa trả\" để xem toàn bộ việc còn lại." : narrowed ? "Đổi tài khoản hoặc từ khoá tìm kiếm." : "Không còn sản phẩm nào chờ trả."}
                action={open.length || narrowed ? <Button onClick={resetFilters}>Xem tất cả việc còn lại</Button> : null}
              />
            ) : null}

            {groups.map((group) => (
              <section key={group.key} className={styles.group} aria-labelledby={`group-${group.key}`}>
                <h3 id={`group-${group.key}`} className={styles.groupHeading} data-urgency={group.urgency}>
                  {group.heading}<span>{integer.format(group.items.length)} sản phẩm</span>
                </h3>
                <ul className={styles.list}>
                  {group.items.map((task) => <SampleRow key={task.id} task={task} {...rowProps} />)}
                </ul>
              </section>
            ))}

            {filter === "done" && posted.length && earnings && !earningsStale && !earningsError ? <SampleResults returned={posted} earnings={earnings} directory={directory} /> : null}
            {filter === "done" && posted.length ? <SampleShops returned={posted} items={items} account={account} /> : null}

            {keeping.length && (filter === "open" || filter === "done") ? (
              <section className={styles.group} aria-labelledby="group-keeping">
                <h3 id="group-keeping" className={styles.groupHeading} data-urgency="keeping">
                  Đang giữ video {KEEP_LIVE_DAYS} ngày<span>{integer.format(keeping.length)} video · đừng xoá hoặc ẩn trước hạn</span>
                </h3>
                <ul className={styles.list}>
                  {keeping.map((task) => <SampleRow key={task.id} task={task} {...rowProps} />)}
                </ul>
              </section>
            ) : null}

            {finished.length ? (
              <details className={styles.posted} open={filter === "done"}>
                <summary>{STAGE_LABELS.met} ({integer.format(finished.length)})</summary>
                <ul className={styles.list}>
                  {finished.map((task) => <SampleRow key={task.id} task={task} {...rowProps} />)}
                </ul>
              </details>
            ) : null}

            {/* A phone reads this after the list, which starts on the first screen; so does the reminder, set up once. */}
            <p className={`${styles.subtle} ${styles.legend}`}>{LEGEND}</p>
          </SampleReminders>
        </>
      )}

      {adding ? (
        <AddSamplesDialog
          accounts={accounts}
          directory={directory}
          text={unsavedNames}
          onText={setUnsavedNames}
          defaultAccount={account || (accounts.length === 1 ? accounts[0] : "")}
          now={now}
          busyDays={busyDays}
          items={items}
          onClose={closeAdding}
          onCreated={(created) => {
            upsertSamples(created);
            setFilter("open");
            setMessage({ tone: "success", text: `Đã thêm ${integer.format(created.length)} hàng mẫu.`, undo: created.map((after) => ({ before: null, after })) });
            closeAdding();
          }}
        />
      ) : null}
      {posting ? (
        <PostedDialog
          key={posting.id}
          task={posting}
          found={found}
          now={now}
          onClose={() => setPosting(null)}
          onSaved={(task) => {
            const edit = { before: listed(posting), after: task };
            upsertSamples([task]);
            setPosting(null);
            const undo = hasChanges(edit) ? [edit] : undefined;
            setMessage(task.status !== "posted" || !task.posted_at
              ? { tone: "success", text: `${task.product_name}: chuyển về chưa trả.`, undo }
              : viaLive(task) ? { tone: "success", text: `${task.product_name}: đã đáp ứng tiêu chí qua LIVE.`, undo }
              : sampleStage(task, now) === "met" ? { tone: "success", text: `${task.product_name}: đã đáp ứng tiêu chí.`, undo }
              : { tone: "success", text: `${task.product_name}: đã đăng. Giữ video đến ${timeOfDay(keepState(task.posted_at, now).until)} · ${shortDate(keepState(task.posted_at, now).until)}.`, undo });
          }}
        />
      ) : null}
      {returningLive && unreturned.length ? (
        <LiveDialog
          items={unreturned}
          directory={directory}
          defaultAccount={account}
          canStart={!live}
          now={now}
          onClose={() => setReturningLive(false)}
          onStart={(session) => { setLive(session); setReturningLive(false); setMessage(null); }}
          onReturned={onLiveReturned}
        />
      ) : null}
      {editing ? (
        <EditSampleDialog
          key={editing.id}
          task={editing}
          accounts={accounts}
          directory={directory}
          now={now}
          busyDays={openCountByDay(items, editing.id)}
          onClose={() => setEditing(null)}
          onSaved={(task) => {
            const edit = { before: listed(editing), after: task };
            upsertSamples([task]);
            setMessage({ tone: "success", text: `Đã lưu ${task.product_name}.`, undo: hasChanges(edit) ? [edit] : undefined });
            setEditing(null);
          }}
          onDeleted={(task) => {
            dropSample(task.id);
            setMessage({ tone: "success", text: `Đã xoá ${task.product_name}.`, undo: [{ before: listed(task), after: null }] });
            setEditing(null);
          }}
        />
      ) : null}
    </section>
  );
}

function FocusPanel({ open, keeping, pace, onTime, priorities, counts, selectedAccount, onAccount, onPost, now, directory }: {
  open: SampleTask[];
  keeping: number;
  pace: number;
  onTime: { posted: number; onTime: number };
  priorities: AccountPriority[];
  counts: Record<SampleUrgency, number>;
  selectedAccount: string;
  onAccount: (code: string) => void;
  onPost?: (task: SampleTask) => void;
  now: Date;
  directory: AccountDirectory;
}) {
  const hot = counts.overdue + counts.urgent;
  // Past the late-posting window a video saves nothing any more, so it is not the one to make first.
  const next = open.find((task) => stillPostable(task, now));
  const nextUrgency = next ? sampleUrgency(next, now) : "done";
  const tone = counts.overdue ? "overdue" : hot ? "urgent" : counts.soon ? "soon" : "calm";
  const atRisk = priorities.filter((entry) => entry.atRisk);
  const waitingLive = open.filter(viaLive).length;
  const [showAccounts, setShowAccounts] = useState(false);
  return (
    <section className={styles.focus} data-tone={tone} aria-labelledby="focus-heading">
      <div className={styles.focusMain}>
        <h3 id="focus-heading" className={styles.focusTitle}>
          {tone === "calm" ? <ShieldCheck size={20} aria-hidden="true" /> : <Flame size={20} aria-hidden="true" />}
          {hot ? `${integer.format(hot)} mẫu cần trả gấp` : counts.soon ? `${integer.format(counts.soon)} mẫu sắp tới hạn` : open.length ? "Chưa có mẫu nào gấp" : "Không còn mẫu chờ trả"}
        </h3>
        {hot ? (
          <p className={styles.focusBreakdown}>
            {counts.overdue ? <span data-urgency="overdue">{integer.format(counts.overdue)} quá hạn</span> : null}
            {counts.urgent ? <span data-urgency="urgent">{integer.format(counts.urgent)} còn ≤ 3 ngày</span> : null}
            {counts.soon ? <span data-urgency="soon">{integer.format(counts.soon)} còn 4–5 ngày</span> : null}
          </p>
        ) : null}
        {atRisk.length ? (
          <p className={styles.risk} role="note">
            <OctagonAlert size={18} aria-hidden="true" />
            <span>
              <strong>{atRisk.map((entry) => directory.label(entry.account)).join(", ")}: có thể bị khoá quyền xin mẫu.</strong>
              {" "}Từ {RESTRICT_MIN_SAMPLES} mẫu trở lên mà chưa trả mẫu nào, TikTok có thể chặn xin mẫu mới. Trả bù trong {LATE_POST_DAYS} ngày sau hạn để mở lại.
            </span>
          </p>
        ) : null}
        {next ? (
          <div className={styles.nextUp} data-urgency={nextUrgency}>
            <div className={styles.nextText}>
              <span className={styles.nextLabel}>Làm trước</span>
              <strong>{next.product_name}</strong>
              <span className={styles.nextMeta}>
                <AccountIdentity directory={directory} code={next.account} markArchived />
                <span className={styles.countdown}><AlarmClock size={15} aria-hidden="true" />{countdownText(new Date(next.deadline_at), now)}</span>
              </span>
            </div>
            {onPost ? <Button key={next.id} tone="primary" leading={<Check size={16} aria-hidden="true" />} onClick={() => onPost(next)} aria-label={`Đánh dấu đã trả ${next.product_name}`}>Đã trả</Button> : null}
          </div>
        ) : null}
        <dl className={styles.insights}>
          <div>
            <dt>Nhịp cần giữ</dt>
            <dd>{pace ? <span className={styles.pace}>{integer.format(pace)} video/ngày</span> : "Không còn video chờ"}</dd>
          </div>
          <div>
            <dt>Đang giữ {KEEP_LIVE_DAYS} ngày</dt>
            <dd>{integer.format(keeping)} video</dd>
          </div>
          <div>
            <dt>Trả đúng hạn</dt>
            <dd>{onTime.posted ? `${integer.format(onTime.onTime)}/${integer.format(onTime.posted)} mẫu` : "Chưa có"}</dd>
          </div>
          {waitingLive ? (
            <div>
              <dt>Chờ LIVE</dt>
              <dd>{integer.format(waitingLive)} mẫu</dd>
            </div>
          ) : null}
        </dl>
        {next && !viaLive(next) ? <PostingTimeHint account={next.account} name={directory.label(next.account)} /> : null}
      </div>

      {priorities.length ? (
        <div className={styles.accountsPanel}>
          <h4 className={styles.accountsTitle}>Tài khoản cần ưu tiên</h4>
          <button type="button" className={styles.accountsToggle} aria-expanded={showAccounts} aria-controls="sample-account-ranking" onClick={() => setShowAccounts((shown) => !shown)}>
            Tài khoản cần ưu tiên ({integer.format(priorities.length)})<ChevronDown size={18} aria-hidden="true" />
          </button>
          <ol id="sample-account-ranking" className={styles.accountList}>
            {priorities.map((entry) => (
              <li key={entry.account}>
                <button type="button" className={styles.accountRow} aria-pressed={selectedAccount === entry.account} onClick={() => onAccount(entry.account)}>
                  <span className={styles.accountTop}>
                    <AccountIdentity directory={directory} code={entry.account} markArchived />
                    <strong>{integer.format(entry.open)}</strong>
                  </span>
                  <span className={styles.stack} aria-hidden="true">
                    {(["overdue", "urgent", "soon", "later"] as const).map((key) => (entry[key] ? <span key={key} data-urgency={key} style={{ flexGrow: entry[key] }} /> : null))}
                  </span>
                  {entry.atRisk ? <span className={styles.riskChip}>Có thể bị khoá xin mẫu</span> : null}
                  <span className={styles.accountMeta}>
                    {accountSummary(entry)}
                    {entry.next ? ` · gần nhất ${countdownText(new Date(entry.next.deadline_at), now).toLocaleLowerCase("vi")}` : ""}
                  </span>
                </button>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </section>
  );
}

/** When past videos of the account to post for earned more. An extra: no answer yet, no clear answer and an error all show nothing. */
function PostingTimeHint({ account, name }: { account: string; name: string }) {
  const { data: life } = useApi<VideoLife>(
    `posting-time:${account}`,
    async () => {
      // Computed over every imported line (about 0.1 s for 20,000 on a desktop): the samples are painted first.
      await whenHistoryLoaded();
      await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
      return loadVideoLife({ accounts: [account] });
    },
    "",
  );
  const best = life?.best_daypart;
  if (!best) return null;
  // Closed: the line stays one line, so the samples below move little when it appears; a press shows what it is based on.
  return (
    <details className={styles.postingTime}>
      <summary>
        <span>Buổi đăng từng bán tốt</span>
        <strong>{DAYPARTS[best.index]}</strong>
        <ChevronDown size={16} aria-hidden="true" />
      </summary>
      <p>
        {name}: {integer.format(best.videos)} video đăng buổi này ra mức giữa {formatMoney(best.actual_commission)} hoa hồng mỗi video trong 30 ngày đầu, gấp {(Math.floor(best.lead * 10) / 10).toLocaleString("vi-VN")} lần mức giữa của {integer.format(best.others)} video đăng buổi khác.
        {" "}Chỉ tính video đã có đơn, gồm cả đơn đang chờ; video hẹn giờ có thể mang giờ tải lên. Đây là số đã qua, không phải dự báo.{" "}
        <Link href={`/analytics?tab=commerce&account=${encodeURIComponent(account)}`}>Xem ở trang Phân tích, cuối tab Sản phẩm & nội dung</Link>
      </p>
    </details>
  );
}

function accountSummary(entry: AccountPriority) {
  const parts = [
    entry.overdue ? `${entry.overdue} quá hạn` : "",
    entry.urgent ? `${entry.urgent} còn ≤ 3 ngày` : "",
    entry.soon ? `${entry.soon} còn 4–5 ngày` : "",
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : `${entry.open} chưa gấp`;
}

function earnedText(video: VideoEarnings | undefined) {
  if (!video) return "Chưa thấy đơn của video này trong các tệp đã nhập";
  if (!video.orders) return "Chỉ có đơn không đủ điều kiện";
  return `${integer.format(video.orders)} đơn · hoa hồng đã quyết toán ${formatMoney(video.settled_commission)}, đang chờ ${formatMoney(video.pending_commission)}${video.unknown_lines ? `, ${integer.format(video.unknown_lines)} dòng chưa rõ trạng thái` : ""}`;
}

/** Do the free samples pay: the videos of the returned samples in view, summed. */
function SampleResults({ returned, earnings, directory }: { returned: SampleTask[]; earnings: Record<string, VideoEarnings>; directory: AccountDirectory }) {
  const result = sampleResults(returned, earnings);
  const severalAccounts = new Set(returned.map((task) => task.account)).size > 1;
  const limits = [
    result.unlinked ? `${integer.format(result.unlinked)} mẫu trả bằng LIVE hoặc không có link video đầy đủ nên không được tính.` : "",
    result.unimported ? `${integer.format(result.unimported)} mẫu chưa thấy đơn của video trong các tệp đã nhập: chưa rõ, không phải bằng 0.` : "",
    result.unknownLines ? `${integer.format(result.unknownLines)} dòng đơn chưa rõ trạng thái không được cộng.` : "",
  ].filter(Boolean).join(" ");
  return (
    <section className={styles.results} aria-labelledby="results-heading">
      <h3 id="results-heading" className={styles.groupHeading} data-urgency="later">Kết quả mẫu đã trả</h3>
      {result.withData ? (
        <dl className={styles.resultFigures}>
          <div><dt>Có số liệu đơn</dt><dd>{integer.format(result.withData)}/{integer.format(returned.length)} mẫu</dd></div>
          <div><dt>Ra đơn</dt><dd>{integer.format(result.sold)} mẫu</dd></div>
          <div><dt>Không có đơn đủ điều kiện</dt><dd>{integer.format(result.soldNothing)} mẫu</dd></div>
          <div><dt>Hoa hồng đã quyết toán</dt><dd>{formatMoney(result.settled)}</dd></div>
          <div><dt>Đang chờ</dt><dd>{formatMoney(result.pending)}</dd></div>
          {result.average === null ? null : <div><dt>Trung bình mỗi mẫu có số liệu (cả đang chờ)</dt><dd>{formatMoney(result.average)}</dd></div>}
        </dl>
      ) : <p className={styles.subtle}>Chưa mẫu đã trả nào có số liệu đơn của video.</p>}
      {result.best.length ? (
        <>
          <h4 className={styles.bestTitle}>Mẫu ra hoa hồng cao nhất (cả đang chờ)</h4>
          <ol className={styles.accountList}>
            {result.best.map(({ task, others, commission }) => (
              <li key={task.id} className={styles.bestRow}>
                <span className={styles.bestName}>
                  {task.product_name}{others ? ` +${integer.format(others)} mẫu` : ""}
                  {severalAccounts || directory.get(task.account).archived ? <AccountIdentity directory={directory} code={task.account} markArchived /> : null}
                </span>
                <strong>{formatMoney(commission)}</strong>
              </li>
            ))}
          </ol>
        </>
      ) : null}
      {limits ? <p className={styles.subtle}>{limits}</p> : null}
    </section>
  );
}

/** Where another sample is worth asking for: the shops whose samples paid. An extra: loading, nothing found and an error show nothing. */
function SampleShops({ returned, items, account }: { returned: SampleTask[]; items: readonly SampleTask[]; account: string }) {
  const asked = returned.flatMap((task) => {
    const video = videoOf(task);
    return video ? [{ video, product_name: task.product_name }] : [];
  });
  // Every sample of the viewed accounts, whatever the search: a product with a sample of its name is not offered as new.
  const names = [...new Set(items.filter((task) => !account || task.account === account).map((task) => task.product_name))].sort();
  const { data, error, stale } = useApi<SampleShop[]>(
    `sample-shops:${JSON.stringify([asked, names, account])}`,
    async () => {
      if (!asked.length) return [];
      await whenHistoryLoaded();
      return loadSampleShops(asked, names, account ? [account] : []);
    },
    "",
    { keepScope: "sample-shops" },
  );
  if (!data?.length || stale || error) return null;
  return (
    <section className={styles.results} aria-labelledby="shops-heading">
      <h3 id="shops-heading" className={styles.groupHeading} data-urgency="later">Shop có mẫu ra hoa hồng tốt</h3>
      <p className={styles.subtle}>Để cân nhắc khi xin thêm mẫu. Xếp theo hoa hồng trung bình mỗi mẫu ra đơn (đã quyết toán và đang chờ), chỉ tính đúng sản phẩm mẫu trong video trả mẫu. Báo cáo không biết shop còn gửi mẫu hay không.</p>
      <ol className={styles.accountList}>
        {data.map((shop) => (
          <li key={shop.id} className={styles.bestRow}>
            <span className={styles.bestName}>{shop.name}</span>
            <strong>{formatMoney(shop.average)}/mẫu</strong>
            <p className={styles.shopLine}>{integer.format(shop.samples)} mẫu ra đơn, tổng {formatMoney(shop.commission)}</p>
            {shop.more.length ? (
              <>
                <p className={styles.shopLine}>Sản phẩm khác của shop đã ra hoa hồng, chưa có mẫu nào trùng tên:</p>
                <ul className={styles.shopMore}>
                  {shop.more.map((product) => <li key={product.name}>{product.name} · {formatMoney(product.actual_commission)}</li>)}
                </ul>
              </>
            ) : null}
          </li>
        ))}
      </ol>
    </section>
  );
}

function SampleRow({ task, earnings, earningsStale, likely, likelyStale, now, directory, writer, onPost, onEdit }: {
  task: SampleTask;
  earnings: Record<string, VideoEarnings> | null;
  /** Loading for a changed list: a video that is missing so far is not yet known to be without orders. */
  earningsStale: boolean;
  likely: Record<number, LikelyReturn> | null;
  /** Still the answer for the list before the last change. */
  likelyStale: boolean;
  now: Date;
  directory: AccountDirectory;
  writer: boolean;
  onPost: (task: SampleTask, found?: LikelyReturn) => void;
  onEdit: (task: SampleTask) => void;
}) {
  const urgency = sampleUrgency(task, now);
  const deadline = new Date(task.deadline_at);
  const live = viaLive(task);
  const keep = task.posted_at && sampleStage(task, now) === "keeping" ? keepState(task.posted_at, now) : null;
  const late = lateByMs(task);
  const video = videoOf(task);
  const found = urgency === "done" ? undefined : likely?.[task.id];
  const keepHours = keep ? Math.round(keep.progress * KEEP_LIVE_DAYS * 24) : 0;
  return (
    <li className={styles.item} data-urgency={keep ? "keeping" : urgency}>
      <div className={styles.itemMain}>
        <p className={styles.name}>{task.product_name}</p>
        <p className={styles.meta}>
          <AccountIdentity directory={directory} code={task.account} markArchived />
          <span>Hạn {timeOfDay(deadline)} · {shortDate(deadline)}</span>
          {task.extended ? <span className={styles.tag}>Đã gia hạn</span> : null}
          {live && urgency !== "done" ? <span className={styles.tag}><Radio size={12} aria-hidden="true" />Chờ LIVE</span> : null}
          {task.note ? <span className={styles.note}>{task.note}</span> : null}
        </p>
        {found && writer ? (
          <p className={styles.likely}>
            <span>Có vẻ đã trả: {found.live ? "LIVE có đơn đầu lúc" : "video đăng"} {timeOfDay(new Date(found.posted_at))} · {shortDate(new Date(found.posted_at))}{found.live ? "," : ""} đã có {integer.format(found.orders)} đơn của sản phẩm này.</span>
            <Button size="sm" disabled={likelyStale} aria-label={`Ghi nhận ${found.live ? "LIVE" : "video"} đã trả ${task.product_name}`} onClick={() => onPost(task, found)}>Ghi nhận</Button>
          </p>
        ) : null}
      </div>
      <div className={styles.when}>
        {urgency === "done" && task.posted_at ? (
          <>
            <span className={styles.flag} data-urgency={late > 0 ? "overdue" : "done"}>{late > 0 ? `Trễ ${spanText(late)}` : "Đúng hạn"}</span>
            <span className={styles.postedAt}>{live ? "LIVE" : "Đăng"} {timeOfDay(new Date(task.posted_at))} · {shortDate(new Date(task.posted_at))}</span>
            {keep ? (
              <div
                className={styles.keep}
                role="progressbar"
                aria-label={`Giữ video ${KEEP_LIVE_DAYS} ngày`}
                aria-valuemin={0}
                aria-valuemax={KEEP_LIVE_DAYS * 24}
                aria-valuenow={keepHours}
                aria-valuetext={`Ngày ${keep.day}/${KEEP_LIVE_DAYS}, còn ${spanText(keep.leftMs)}`}
              >
                <span className={styles.keepTrack}><span style={{ transform: `scaleX(${keep.progress})` }} /></span>
                <span className={styles.keepText}>Ngày {keep.day}/{KEEP_LIVE_DAYS} · còn {spanText(keep.leftMs)}</span>
              </div>
            ) : <span className={styles.postedAt}><ShieldCheck size={14} aria-hidden="true" />{STAGE_LABELS.met}{live ? "" : `, đã giữ đủ ${KEEP_LIVE_DAYS} ngày`}</span>}
            {!live && isWebUrl(task.video_url) ? <a className={styles.videoLink} href={task.video_url ?? undefined} target="_blank" rel="noreferrer">Mở video<ExternalLink size={14} aria-hidden="true" /></a> : null}
            {video && earnings && (earnings[video] || !earningsStale) ? <span className={styles.earned}>{earnedText(earnings[video])}</span> : null}
          </>
        ) : urgency === "done" ? (
          <span className={styles.flag} data-urgency="done">{STAGE_LABELS.met}</span>
        ) : (
          <>
            <span className={styles.flag} data-urgency={urgency}>{URGENCY_LABELS[urgency]}</span>
            <span className={styles.countdown}><AlarmClock size={15} aria-hidden="true" />{countdownText(deadline, now)}</span>
            {urgency === "overdue" ? <span className={styles.latePost}>{latePostText(deadline, now)}</span> : null}
          </>
        )}
      </div>
      <div className={styles.actions}>
        {writer ? (
          <>
            {urgency === "done" ? (
              <Button tone="quiet" onClick={() => onPost(task)} aria-label={`Sửa giờ trả của ${task.product_name}`}>Giờ trả</Button>
            ) : (
              <Button className={styles.postButton} leading={<Check size={16} aria-hidden="true" />} onClick={() => onPost(task)} aria-label={`Đánh dấu đã trả ${task.product_name}`}>Đã trả</Button>
            )}
            <Button tone="quiet" className={styles.edit} aria-label={`Sửa ${task.product_name}`} onClick={() => onEdit(task)}><Pencil size={16} aria-hidden="true" /></Button>
          </>
        ) : <span className={styles.readOnly}>{urgency === "done" ? "Đã trả" : "Chưa trả"}</span>}
      </div>
    </li>
  );
}

function AccountSelect({ value, onChange, accounts, directory, error }: { value: string; onChange: (value: string) => void; accounts: string[]; directory: AccountDirectory; error?: string }) {
  return (
    <Field label="Tài khoản TikTok" error={error}>
      {({ id, describedBy, invalid }) => (
        <NativeSelect id={id} required aria-invalid={invalid || undefined} aria-describedby={describedBy} value={value} onChange={(event) => onChange(event.target.value)}>
          {value ? null : <option value="" disabled>Chọn tài khoản…</option>}
          {accounts.map((code) => <option key={code} value={code}>{directory.label(code)}</option>)}
        </NativeSelect>
      )}
    </Field>
  );
}

function AddSamplesDialog({ accounts, directory, defaultAccount, text, onText, now, busyDays, items, onClose, onCreated }: {
  text: string;
  onText: (text: string) => void;
  accounts: string[];
  directory: AccountDirectory;
  defaultAccount: string;
  now: Date;
  busyDays: Map<string, number>;
  /** Every sample, for how the returned ones of a pasted product did. */
  items: readonly SampleTask[];
  onClose: () => void;
  onCreated: (items: SampleTask[]) => void;
}) {
  const formId = useId();
  const [account, setAccount] = useState(defaultAccount);
  const [date, setDate] = useState("");
  const [time, setTime] = useState("23:59");
  const [note, setNote] = useState("");
  const [live, setLive] = useState(false);
  /** Remounts the calendar on the month of a deadline set by the button below it. */
  const [pickerKey, setPickerKey] = useState(0);
  const [error, setError] = useState("");
  const [accountError, setAccountError] = useState("");
  const [namesError, setNamesError] = useState("");
  const [dateError, setDateError] = useState("");
  const [saving, setSaving] = useState(false);
  const names = productNamesFromText(text);

  function receivedToday() {
    const due = localInputs(new Date(now.getFullYear(), now.getMonth(), now.getDate() + SAMPLE_DAYS, 23, 59));
    setDate(due.date);
    setTime(due.time);
    setDateError("");
    setPickerKey((value) => value + 1);
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const deadline = deadlineFromInputs(date, time);
    const noNames = !names.length ? "Nhập ít nhất một tên sản phẩm." : names.length > MAX_NAMES ? `Mỗi lần thêm tối đa ${MAX_NAMES} sản phẩm.` : "";
    setAccountError(account ? "" : "Hãy chọn tài khoản nhận hàng mẫu.");
    setNamesError(noNames);
    setDateError(deadline ? "" : "Chọn ngày trên lịch và giờ hạn chót.");
    if (!account || noNames || !deadline) {
      setError("");
      return showFault(formId);
    }
    setSaving(true);
    setError("");
    try {
      const saved = (await createSamples({ account, product_names: names, deadline_at: deadline, note, live })).items;
      onText("");
      onCreated(saved);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể thêm hàng mẫu."));
      setSaving(false);
      showFault(formId);
    }
  }

  return (
    <AppDialog
      open
      // Closed during the save, the kept list could be sent a second time.
      onOpenChange={(open) => { if (!open && !saving) onClose(); }}
      title="Thêm hàng mẫu"
      description="Dán cả danh sách, mỗi dòng một sản phẩm; tất cả dùng chung tài khoản và hạn chót."
      className={styles.wideDialog}
      footer={<>
        <Button disabled={saving} onClick={() => { onText(""); onClose(); }}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>{names.length > 1 ? `Thêm ${integer.format(names.length)} sản phẩm` : "Thêm sản phẩm"}</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <AccountSelect value={account} onChange={(value) => { setAccount(value); setAccountError(""); }} accounts={accounts} directory={directory} error={accountError} />
        <div className={styles.checkedNames}>
          <Field label="Tên sản phẩm" error={namesError} hint={`${integer.format(names.length)} sản phẩm · mỗi dòng một sản phẩm, tối đa ${MAX_NAMES}. Dán danh sách trước khi nhận mẫu để xem sản phẩm nào từng bán. Chỉ so đúng nguyên tên.`}>
            {({ id, describedBy, invalid }) => <TextArea id={id} rows={4} value={text} aria-describedby={describedBy} aria-invalid={invalid || undefined} placeholder={"Tên sản phẩm 1\nTên sản phẩm 2"} onChange={(event) => { onText(event.target.value); setNamesError(""); }} />}
          </Field>
          <SampleCheckList text={text} onText={onText} items={items} now={now} disabled={saving} />
        </div>
        <DateTimePicker key={pickerKey} legend="Hạn chót trả mẫu" mode="deadline" date={date} time={time} onDate={(value) => { setDate(value); setDateError(""); }} onTime={setTime} now={now} busyDays={busyDays} error={dateError} />
        <div className={styles.extendRow}>
          <Button type="button" size="sm" leading={<CalendarPlus size={16} aria-hidden="true" />} onClick={receivedToday}>Nhận hàng hôm nay: +{SAMPLE_DAYS} ngày</Button>
          <span className={styles.subtle}>TikTok thường cho {SAMPLE_DAYS} ngày từ lúc nhận hàng.</span>
        </div>
        <MethodSwitch label="Dự định trả bằng" live={live} onLive={setLive} />
        <Field label="Ghi chú" optional>
          {({ id }) => <TextInput id={id} value={note} maxLength={500} placeholder="Ví dụ: shop yêu cầu quay ngoài trời" onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}

/** Marks a sample returned: at the time its video went up (from a full link, else now) or its LIVE ended; or corrects that, or undoes it. */
function PostedDialog({ task, found, now, onClose, onSaved }: { task: SampleTask; /** The video or LIVE that looks like the return. */ found?: LikelyReturn; now: Date; onClose: () => void; onSaved: (task: SampleTask) => void }) {
  const formId = useId();
  const foundVideo = found && !found.live ? tiktokVideoUrl(found.content_id) : "";
  const [initial] = useState(() => localInputs(task.posted_at ? new Date(task.posted_at) : now));
  /** What the user chose; from then on neither the link nor the found LIVE moves the time. */
  const [picked, setPicked] = useState<{ date: string; time: string } | null>(null);
  const [live, setLive] = useState(() => found?.live ?? viaLive(task));
  const [videoUrl, setVideoUrl] = useState(foundVideo || (viaLive(task) ? "" : task.video_url ?? ""));
  // A saved time was confirmed by the user, so only a sample not posted yet takes it from the link or the found LIVE.
  const linked = task.status === "posted" ? null
    : live ? (found?.live ? Date.parse(found.posted_at) : null)
    : videoPostedAt(videoContentId(videoUrl.trim()), now.getTime());
  const { date, time } = picked ?? (linked === null ? initial : localInputs(new Date(linked)));
  const [error, setError] = useState("");
  const [timeError, setTimeError] = useState("");
  const [linkError, setLinkError] = useState("");
  const pick = (part: { date?: string; time?: string }) => {
    setPicked((current) => ({ ...(current ?? { date, time }), ...part }));
    setTimeError("");
  };
  const [saving, setSaving] = useState(false);
  const postedAt = deadlineFromInputs(date, time);
  const preview = postedAt ? { ...task, posted_at: postedAt } : null;
  const late = preview ? lateByMs(preview) : 0;
  const keepUntil = postedAt ? keepState(postedAt, now).until : null;

  async function save(changes: Parameters<typeof updateSample>[1]) {
    setSaving(true);
    setError("");
    try {
      onSaved(await updateSample(task.id, changes));
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu giờ trả mẫu."));
      setSaving(false);
      showFault(formId);
    }
  }

  function submit(event: SyntheticEvent) {
    event.preventDefault();
    const wrongTime = !postedAt ? "Chọn ngày và giờ." : Date.parse(postedAt) > now.getTime() + 5 * 60_000 ? "Giờ trả mẫu không được ở tương lai." : "";
    const wrongLink = !live && videoUrl.trim() && !isWebUrl(videoUrl.trim()) ? "Link video phải bắt đầu bằng https://." : "";
    setTimeError(wrongTime);
    setLinkError(wrongLink);
    if (!postedAt || wrongTime || wrongLink) {
      setError("");
      return showFault(formId);
    }
    void save({ status: "posted", posted_at: postedAt, video_url: live ? LIVE_URL : videoUrl.trim() });
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title={task.status === "posted" ? "Sửa giờ trả mẫu" : "Đánh dấu đã trả mẫu"}
      description={task.product_name}
      className={styles.wideDialog}
      footer={<>
        {task.status === "posted" ? (
          <Button tone="quiet" className={styles.deleteButton} leading={<Undo2 size={16} aria-hidden="true" />} disabled={saving} onClick={() => void save({ status: "todo", ...(live === viaLive(task) ? {} : { video_url: live ? LIVE_URL : "" }) })}>Chuyển về chưa trả</Button>
        ) : null}
        <Button onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>{live ? "Lưu đã đáp ứng tiêu chí" : "Lưu giờ đăng"}</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={submit} noValidate>
        <MethodSwitch label="Trả bằng" live={live} onLive={setLive} />
        {live ? <LiveRule /> : null}
        {/* Above the calendar: a pasted link fills the time in by itself. */}
        {live ? null : (
          <Field label="Link video" optional error={linkError}>
            {({ id, describedBy, invalid }) => <TextInput id={id} type="url" inputMode="url" maxLength={500} value={videoUrl} aria-invalid={invalid || undefined} aria-describedby={describedBy} placeholder="https://www.tiktok.com/@kenh/video/..." onChange={(event) => { const onLive = viaLive({ video_url: event.target.value }); setVideoUrl(onLive ? "" : event.target.value); setLinkError(""); if (onLive) setLive(true); }} />}
          </Field>
        )}
        {/* The key opens the calendar on the month the link or the LIVE names. */}
        <DateTimePicker key={linked} legend={live ? MET_LEGEND : "Video lên sóng lúc"} mode="posted" date={date} time={time} onDate={(value) => pick({ date: value })} onTime={(value) => pick({ time: value })} now={now} max={now} error={timeError} />
        {live ? <MetHint /> : null}
        {preview && keepUntil ? (
          <div className={styles.postPreview} data-urgency={late > 0 ? "overdue" : "done"} aria-live="polite">
            <strong>{late > 0 ? `Trễ hạn ${spanText(late)}` : `Đúng hạn, sớm ${spanText(late)}`}</strong>
            <span>Hạn {timeOfDay(new Date(task.deadline_at))} · {shortDate(new Date(task.deadline_at))}{live ? " · đã đáp ứng tiêu chí, không phải giữ video" : ` · giữ video đến ${timeOfDay(keepUntil)} · ${shortDate(keepUntil)}`}</span>
            {linked !== null && !picked ? <span>{live ? "Giờ lấy từ đơn đầu của sản phẩm trong buổi LIVE, chưa chắc là lúc đủ điều kiện." : "Giờ đăng lấy từ link video; video hẹn giờ có thể mang giờ tải lên."} Chưa đúng thì sửa ở trên.</span> : null}
          </div>
        ) : null}
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}

function EditSampleDialog({ task, accounts, directory, now, busyDays, onClose, onSaved, onDeleted }: {
  task: SampleTask;
  accounts: string[];
  directory: AccountDirectory;
  now: Date;
  busyDays: Map<string, number>;
  onClose: () => void;
  onSaved: (task: SampleTask) => void;
  onDeleted: (task: SampleTask) => void;
}) {
  const formId = useId();
  const initial = localInputs(new Date(task.deadline_at));
  const [name, setName] = useState(task.product_name);
  const [account, setAccount] = useState(task.account);
  const [date, setDate] = useState(initial.date);
  const [time, setTime] = useState(initial.time);
  const [extended, setExtended] = useState(task.extended);
  const [live, setLive] = useState(() => viaLive(task));
  const [note, setNote] = useState(task.note ?? "");
  const [error, setError] = useState("");
  const [nameError, setNameError] = useState("");
  const [dateError, setDateError] = useState("");
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // Remounts the calendar on the new month after an extension.
  const [pickerKey, setPickerKey] = useState(0);

  function extend() {
    const deadline = new Date(deadlineFromInputs(date, time) ?? task.deadline_at);
    const next = localInputs(new Date(deadline.getFullYear(), deadline.getMonth(), deadline.getDate() + EXTENSION_DAYS, deadline.getHours(), deadline.getMinutes()));
    setDate(next.date);
    setTime(next.time);
    setExtended(true);
    setPickerKey((value) => value + 1);
  }

  async function submit(event: SyntheticEvent) {
    event.preventDefault();
    const deadline = deadlineFromInputs(date, time);
    setNameError(name.trim() ? "" : "Tên sản phẩm là bắt buộc.");
    setDateError(deadline ? "" : "Chọn ngày và giờ hạn chót.");
    if (!name.trim() || !deadline) {
      setError("");
      return showFault(formId);
    }
    setSaving(true);
    setError("");
    try {
      onSaved(await updateSample(task.id, { product_name: name, account, deadline_at: deadline, extended, note: note.trim(), ...(live === viaLive(task) ? {} : { video_url: live ? LIVE_URL : "" }) }));
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu hàng mẫu."));
      setSaving(false);
      showFault(formId);
    }
  }

  async function remove() {
    setSaving(true);
    // Faults of an earlier save attempt would take the focus from the answer to this one.
    setNameError("");
    setDateError("");
    try {
      await deleteSample(task.id);
      onDeleted(task);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể xoá hàng mẫu."));
      setSaving(false);
      showFault(formId);
    }
  }

  return (
    <AppDialog
      open
      onOpenChange={(open) => { if (!open) onClose(); }}
      title="Sửa hàng mẫu"
      description={task.product_name}
      className={styles.wideDialog}
      footer={confirmDelete ? <>
        {/* Not on the button just pressed: a double click must not delete. */}
        <strong className={styles.deleteButton} role="status">Xoá hẳn hàng mẫu này?</strong>
        <Button key="keep" autoFocus onClick={() => setConfirmDelete(false)}>Giữ lại</Button>
        <Button key="delete" tone="danger" leading={<Trash2 size={16} aria-hidden="true" />} loading={saving} onClick={() => void remove()}>Xoá hẳn</Button>
      </> : <>
        <Button tone="danger" className={styles.deleteButton} leading={<Trash2 size={16} aria-hidden="true" />} onClick={() => setConfirmDelete(true)} disabled={saving}>Xoá</Button>
        <Button onClick={onClose}>Huỷ</Button>
        <Button tone="primary" type="submit" form={formId} loading={saving}>Lưu</Button>
      </>}
    >
      <form id={formId} className={styles.form} onSubmit={(event) => void submit(event)} noValidate>
        <Field label="Tên sản phẩm" error={nameError}>
          {({ id, describedBy, invalid }) => <TextInput id={id} required maxLength={200} value={name} aria-invalid={invalid || undefined} aria-describedby={describedBy} onChange={(event) => { setName(event.target.value); setNameError(""); }} />}
        </Field>
        {/* An archived account is not in the list; without its own option the sample would move to another account. */}
        <AccountSelect value={account} onChange={setAccount} accounts={accounts.includes(task.account) ? accounts : [task.account, ...accounts]} directory={directory} />
        <DateTimePicker key={pickerKey} legend="Hạn chót trả mẫu" mode="deadline" date={date} time={time} onDate={(value) => { setDate(value); setDateError(""); }} onTime={setTime} now={now} busyDays={busyDays} error={dateError} />
        <div className={styles.extendRow}>
          <Button type="button" size="sm" leading={<CalendarPlus size={16} aria-hidden="true" />} onClick={extend}>Gia hạn +{EXTENSION_DAYS} ngày</Button>
          <span className={styles.subtle}>{extended ? "Đã gia hạn. TikTok thường chỉ cho gia hạn một lần." : "TikTok thường cho gia hạn một lần."}</span>
        </div>
        {task.status === "posted" ? null : <MethodSwitch label="Dự định trả bằng" live={live} onLive={setLive} />}
        <Field label="Ghi chú" optional>
          {({ id }) => <TextInput id={id} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} />}
        </Field>
        {error ? <p className={styles.message} data-tone="danger" role="alert">{error}</p> : null}
      </form>
    </AppDialog>
  );
}
