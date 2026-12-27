"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Flag, Minus, MoonStar, Plus } from "lucide-react";
import { LoadError, canWrite } from "@/components/ui";
import { EmptyState, Field, IconButton, LoadingState, NativeSelect, Progress, SegmentedControl } from "@/components/ui-system";
import type { AccountDirectory } from "@/lib/account-directory";
import { loadReportModel, type CurrentUser } from "@/lib/api";
import { contentWorth, extraPerMonth, milestones, MIN_WORTH_ITEMS, nightOrders, race, standing, type ContentWorth, type Milestones, type Night, type Race } from "@/lib/engine/race";
import { activeAccountCodes, resolveAccounts } from "@/lib/engine/report-model";
import { formatDay, formatMoney, formatShortDay, integer, percent, vietnamToday } from "@/lib/format";
import { amountsHidden } from "@/lib/hide-amounts";
import { useApi } from "@/lib/use-api";
import { useSampleList } from "@/lib/sample-store";
import { useNow } from "@/lib/use-now";
import { recapWeek, weeklyRecap, type Recap } from "@/lib/weekly-recap";
import type { ReportModel } from "@/lib/engine/report-model";
import { RaceChart } from "./race-chart";
import { FundSection } from "./race-fund";
import styles from "./race.module.css";

async function loadRace(asked: string, today: string) {
  const model = await loadReportModel();
  const accounts = resolveAccounts(model.settings, asked ? [asked] : null);
  return {
    model,
    everyAccount: activeAccountCodes(model.settings),
    empty: !model.lines.some((line) => accounts.includes(line.account)),
    run: race(model, accounts, today),
    video: contentWorth(model, accounts, today, "video"),
    live: contentWorth(model, accounts, today, "live"),
    night: nightOrders(model, accounts),
    ladder: milestones(model, accounts),
  };
}

export function RacePage({ user, accounts, directory }: { user: CurrentUser; accounts: string[]; directory: AccountDirectory }) {
  const router = useRouter();
  const pathname = usePathname();
  const asked = useSearchParams().get("account") ?? "";
  const account = accounts.includes(asked) ? asked : "";
  const today = vietnamToday();
  const { data, error, retry } = useApi(`race:${account}:${today}`, () => loadRace(account, today), "Không thể tải đường đua.");
  const writer = canWrite(user);

  if (!data) return error ? <LoadError message={error} onRetry={retry} /> : <LoadingState label="Đang dựng đường đua…" />;

  const picker = accounts.length > 1 ? (
    <Field label="Tài khoản" className={styles.picker}>
      {({ id }) => (
        <NativeSelect id={id} value={account} onChange={(event) => router.replace(event.target.value ? `${pathname}?account=${encodeURIComponent(event.target.value)}` : pathname, { scroll: false })}>
          <option value="">Tất cả tài khoản</option>
          {accounts.map((code) => <option key={code} value={code}>{directory.label(code)}</option>)}
        </NativeSelect>
      )}
    </Field>
  ) : null;

  if (data.empty) return (
    <div className={styles.page}>
      {picker}
      <EmptyState
        icon={Flag}
        title="Đường đua đang chờ vạch xuất phát"
        description={!accounts.length ? "Tạo tài khoản TikTok, rồi nhập tệp đầu tiên để thấy bạn chạy tới đâu." : "Nhập tệp TikTok đầu tiên để thấy bạn chạy tới đâu."}
        action={writer ? <Link className="button-link" href={accounts.length ? "/imports" : "/accounts"}>{accounts.length ? "Nhập dữ liệu" : "Tạo tài khoản"}</Link> : undefined}
      />
    </div>
  );

  return (
    <div className={styles.page}>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      {picker}
      <Hero run={data.run} today={today} directory={directory} writer={writer} />
      <WeekRecap model={data.model} everyAccount={data.everyAccount.length > 1} />
      <div className={styles.grid}>
        <VideoWorth video={data.video} live={data.live} />
        {data.night ? <NightCard night={data.night} /> : null}
        <FundSection model={data.model} accounts={data.everyAccount} writable={writer} />
        <Ladder ladder={data.ladder} />
      </div>
    </div>
  );
}

// ---- the race --------------------------------------------------------------------------------------

const VISITED = "tiktok-affiliate-race-visit";

/** Whether this is the first time today the page is opened on this device. */
function useFirstVisit(today: string) {
  const [first] = useState(() => {
    try {
      return window.localStorage.getItem(VISITED) !== today;
    } catch {
      return false;
    }
  });
  useEffect(() => {
    try {
      window.localStorage.setItem(VISITED, today);
    } catch {
      // Storage is blocked: the fresh-start line may show twice.
    }
  }, [today]);
  return first;
}

/** A line about starting again, shown where what was lost would be. */
function freshStart(run: Race, today: string, first: boolean) {
  if (first && today.endsWith("-01")) return "Tháng mới, vạch xuất phát mới.";
  if (run.gap) return "Nghỉ một nhịp rồi, đường đua vẫn chờ bạn.";
  if (first && new Date(`${today}T00:00:00Z`).getUTCDay() === 1) return "Tuần mới, vạch xuất phát mới.";
  return null;
}

function Hero({ run, today, directory, writer }: { run: Race; today: string; directory: AccountDirectory; writer: boolean }) {
  const [against, setAgainst] = useState<"best" | "last">("best");
  const firstVisit = useFirstVisit(today);
  const name = (month: string) => (month.slice(0, 4) === run.month.slice(0, 4) ? `tháng\u00a0${Number(month.slice(5))}` : `tháng\u00a0${Number(month.slice(5))}/${month.slice(0, 4)}`);
  const ghost = run[against];
  const ghostName = ghost ? name(ghost.month) : "";
  const at = ghost ? standing(run, ghost) : null;
  const fresh = !at || at.diff < 0 ? freshStart(run, today, firstVisit) : null;
  // Against a ghost the line holds the ghost's accounts only.
  const line = ghost?.current ?? run.current;
  const day = line.length;
  const now = day ? line[day - 1] : null;
  const previousName = name(new Date(Date.parse(`${run.month}-01T00:00:00Z`) - 86_400_000).toISOString().slice(0, 7));
  const passed = at && ghost && at.now > ghost.total && ghost.total > 0;
  const names = (codes: string[]) => codes.map((code) => directory.label(code)).join(", ");

  const headline = fresh ? <>{fresh}</>
    : now === null ? <>Chưa có ngày nào của {name(run.month)} để đua.</>
    : !ghost ? (against === "last" && run.best ? <>Chưa có dữ liệu {previousName} để so.</> : <>Đã chạy được <em>{formatMoney(now)}</em> trong {name(run.month)}.</>)
    : passed ? <>Đã vượt cả {ghostName} thêm <em>{formatMoney(at.now - ghost.total)}</em></>
    : !at || Math.abs(at.diff) < 1_000 ? <>Đang ngang sức với {ghostName}</>
    : at.diff > 0 ? <>Đang nhanh hơn <em>{formatMoney(at.diff)}</em> so với {ghostName}</>
    : <>Còn cách <em>{formatMoney(-at.diff)}</em> so với {ghostName}</>;

  return (
    <section className={styles.hero} aria-labelledby="race-title" data-standing={at && !fresh ? (at.diff >= 0 ? "ahead" : "behind") : undefined}>
      <div className={styles.heroTop}>
        <p className={styles.sectionLabel}>Đua với chính mình</p>
        {run.best && run.best.month === run.last?.month ? <p className={styles.sectionLabel}>So với {name(run.best.month)}: tháng trước, cũng là tháng tốt nhất</p> : run.best ? (
          <SegmentedControl aria-label="Đua với tháng nào">
            <button type="button" aria-pressed={against === "best"} onClick={() => setAgainst("best")}>Tháng tốt nhất</button>
            <button type="button" aria-pressed={against === "last"} onClick={() => setAgainst("last")}>Tháng trước</button>
          </SegmentedControl>
        ) : null}
      </div>
      <h2 id="race-title" className={styles.headline}>{headline}</h2>
      <div className={styles.heroFacts}>
        {now !== null ? (
          <p>
            Đến hết ngày {formatDay(run.cutoff)}: <strong>{formatMoney(now)}</strong>
            {at && ghost ? <> · {ghostName} cùng ngày {Math.min(day, ghost.cumulative.length)}: {formatMoney(at.then)}</> : null}
          </p>
        ) : ghost ? <p>Cả {ghostName}: <strong>{formatMoney(ghost.total)}</strong>.</p> : null}
        {/* A passed month always points at the next one to pass. */}
        {passed ? (run.best && run.best.total > (run.best.current.at(-1) ?? 0)
          ? <p>Tiếp theo là cả {name(run.best.month)}: còn <strong>{formatMoney(run.best.total - (run.best.current.at(-1) ?? 0))}</strong>.</p>
          : <p>Từ giờ đến hết tháng, mỗi đơn đều nâng kỷ lục tháng của bạn.</p>) : null}
        {at && ghost && at.perDay !== null && (at.diff < 0 || at.daysLeft <= 7) ? (
          <p>Để bằng cả {ghostName} ({formatMoney(ghost.total)}), {integer.format(at.daysLeft)} ngày còn lại cần khoảng <strong>{formatMoney(Math.ceil(at.perDay / 1_000) * 1_000)}</strong> mỗi ngày.</p>
        ) : null}
        {!run.best && now !== null ? <p>Từ tháng sau sẽ có bóng của tháng này để đuổi theo.</p> : null}
      </div>

      {day || ghost ? <RaceChart days={run.days} current={line} ghost={ghost} ghostName={ghostName} currentName={name(run.month)} /> : null}

      <ul className={styles.notes}>
        {run.holding.length ? <li>So đến ngày {formatShortDay(run.cutoff)} theo lần nhập gần nhất của {names(run.holding)}.</li> : null}
        {ghost?.leftOut.length ? <li>Không tính {names(ghost.leftOut)} khi so với {ghostName}: không có đơn ở một trong hai tháng.</li>
          : !ghost && run.absent.length ? <li>{names(run.absent)} chưa có đơn nào trong tháng này.</li> : null}
        {run.gaps.map(({ account, days }) => <li key={account}>{directory.label(account)}: {integer.format(days)} ngày đến {formatShortDay(run.cutoff)} chưa thấy dữ liệu (nghỉ bán hoặc chưa nhập), nên tháng này có thể thấp hơn thực tế.</li>)}
        {ghost && !ghost.complete ? <li>Dữ liệu {ghostName} chỉ đủ {ghost.importedDays}/{ghost.cumulative.length} ngày, nên bóng có thể thấp hơn thực tế.</li> : null}
        {run.dataUpTo && (run.cutoff ?? run.dataUpTo) < new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) ? (
          <li>Dữ liệu mới đến ngày {formatDay(run.dataUpTo)}.{writer ? <> <Link href="/imports">Nhập tệp mới</Link></> : null}</li>
        ) : null}
        <li>
          {run.keep === null
            ? "Đo bằng hoa hồng thực tế. Đơn đang chờ tính đủ, nên tháng mới có thể còn giảm khi có đơn hoàn."
            : `Đo bằng hoa hồng dự kiến giữ được: đơn đang chờ tính ${percent(run.keep)} (phần đơn cũ của bạn không bị hoàn hay từ chối), tháng nào cũng vậy.${run.pending > 0 && !amountsHidden() ? ` Tháng này đang có ${formatMoney(run.pending)} chờ quyết toán.` : ""}`}
        </li>
      </ul>
    </section>
  );
}

// ---- the week --------------------------------------------------------------------------------------

function WeekRecap({ model, everyAccount }: { model: ReportModel; everyAccount: boolean }) {
  const tasks = useSampleList();
  const now = useNow(60_000);
  // The samples decide the next step, so nothing is said before they are in.
  const recap = tasks ? weeklyRecap(model, tasks, now) : null;
  return recap ? <RecapSection monday={recapWeek(now)} recap={recap} everyAccount={everyAccount} /> : null;
}

function RecapSection({ monday, recap, everyAccount }: { monday: string; recap: Recap; everyAccount: boolean }) {
  const section = useRef<HTMLElement>(null);
  // Where a tap on the Sunday notification lands; built after the browser has looked for the anchor.
  useEffect(() => {
    if (window.location.hash === "#tong-ket") section.current?.scrollIntoView();
  }, []);
  const sunday = new Date(Date.parse(`${monday}T00:00:00Z`) + 6 * 86_400_000).toISOString().slice(0, 10);
  return (
    <section ref={section} id="tong-ket" className={styles.surface} aria-labelledby="recap-title">
      <div className={styles.heading}><div><p className={styles.sectionLabel}>Tổng kết tuần</p><h2 id="recap-title">Tuần {formatShortDay(monday)} – {formatShortDay(sunday)}</h2></div></div>
      <p>{recap.good}</p>
      <p><strong>Nên làm:</strong> {recap.next}</p>
      {everyAccount ? <p className={styles.note}>Tính trên mọi tài khoản đang dùng.</p> : null}
    </section>
  );
}

// ---- what a video is worth -------------------------------------------------------------------------

const MAX_PER_WEEK = 50;

function VideoWorth({ video, live }: { video: ContentWorth; live: ContentWorth }) {
  const [perWeek, setPerWeek] = useState(3);
  return (
    <section className={styles.surface} aria-labelledby="worth-title">
      <div className={styles.heading}><div><p className={styles.sectionLabel}>Một video đáng giá bao nhiêu</p><h2 id="worth-title">{video.median === null ? "Cần thêm video để tính" : "Một video mang về khoảng"}</h2></div></div>
      {video.median === null ? (
        <p>Cần ít nhất {MIN_WORTH_ITEMS} video có đơn đã đăng đủ 30 ngày, hiện có {integer.format(video.count)}.</p>
      ) : (
        <>
          <p className={styles.figure}>{formatMoney(Math.round(video.median))}</p>
          <p>Trong 30 ngày đầu, tính theo video ở giữa: một nửa số video kiếm hơn, một nửa kiếm ít hơn.</p>
          <div className={styles.stepper} role="group" aria-label="Số video đăng thêm mỗi tuần">
            <span>Đăng thêm</span>
            <IconButton label="Bớt một video" disabled={perWeek <= 1} onClick={() => setPerWeek(perWeek - 1)}><Minus size={16} aria-hidden="true" /></IconButton>
            <strong>{perWeek}</strong>
            <IconButton label="Thêm một video" disabled={perWeek >= MAX_PER_WEEK} onClick={() => setPerWeek(perWeek + 1)}><Plus size={16} aria-hidden="true" /></IconButton>
            <span>video mỗi tuần</span>
          </div>
          <p className={styles.payoff} role="status">khoảng <strong>+{formatMoney(extraPerMonth(video.median, perWeek))}</strong> mỗi tháng, nếu mỗi video có đơn như các video ở trên</p>
        </>
      )}
      {live.median !== null ? <p>Một buổi LIVE mang về khoảng <strong>{formatMoney(Math.round(live.median))}</strong> ({integer.format(live.count)} buổi có đơn).</p> : null}
      <p className={styles.note}>Tính trên {integer.format(video.count)} video có đơn đã đăng từ 30 ngày trước; video không có đơn không nằm trong tệp.</p>
    </section>
  );
}

// ---- money while asleep ----------------------------------------------------------------------------

function NightCard({ night }: { night: Night }) {
  const before = new Date(Date.parse(`${night.morning}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const month = `tháng ${Number(night.morning.slice(5, 7))}`;
  const tally = night.last.orders ? night.last : night.month;
  return (
    <section className={styles.surface} data-night="true" aria-labelledby="night-title">
      <div className={styles.heading}>
        <div><p className={styles.sectionLabel}>Tiền về lúc ngủ</p><h2 id="night-title">{night.last.orders ? `Đêm ${formatShortDay(before)} rạng ${formatShortDay(night.morning)}` : `Các đêm ${month}`}</h2></div>
        <MoonStar className={styles.moon} size={28} aria-hidden="true" />
      </div>
      <p className={styles.figure}>{formatMoney(tally.commission)}</p>
      <p>{integer.format(tally.orders)} đơn đặt từ 23:00 đến 06:00 (đến ngày {formatDay(night.morning)}, ngày cuối đã nhập).</p>
      {night.last.orders && night.month.orders ? <p>Cả {month}: <strong>{formatMoney(night.month.commission)}</strong> từ {integer.format(night.month.orders)} đơn lúc đêm.</p> : null}
    </section>
  );
}

// ---- milestones ------------------------------------------------------------------------------------

function Ladder({ ladder }: { ladder: Milestones }) {
  const section = useRef<HTMLElement>(null);
  // The section is built once the report has loaded, after the browser has looked for the anchor.
  useEffect(() => {
    if (window.location.hash === "#cot-moc") section.current?.scrollIntoView();
  }, []);
  // The steps are public: a bar, or the number of steps passed, would give a hidden total away.
  const hidden = amountsHidden();
  const passed = hidden ? [] : [...ladder.passed].reverse();
  const rows = (list: typeof passed) => list.map(({ amount, day }) => (
    <li key={amount}><Flag size={14} aria-hidden="true" /><strong>{formatMoney(amount)}</strong><span>{day ? formatDay(day) : "không rõ ngày"}</span></li>
  ));
  return (
    <section ref={section} id="cot-moc" className={styles.surface} aria-labelledby="ladder-title">
      <div className={styles.heading}><div><p className={styles.sectionLabel}>Cột mốc</p><h2 id="ladder-title">Đã đi được {formatMoney(ladder.total)}</h2></div></div>
      {hidden ? <p className={styles.note}>Đang ẩn số tiền: hiện lại để xem các mốc.</p> : ladder.next ? (
        <Progress
          value={(ladder.total / ladder.next) * 100}
          label={`Còn ${formatMoney(ladder.next - ladder.total)} đến mốc ${formatMoney(ladder.next)}`}
          detail={`${Math.floor((ladder.total / ladder.next) * 100)}%`}
        />
      ) : <p>Đã qua mọi mốc trên đường đua.</p>}
      {passed.length ? (
        <>
          <ol className={styles.ladder} aria-label="Mốc đã qua">{rows(passed.slice(0, 3))}</ol>
          {passed.length > 3 ? <details className={styles.disclosure}><summary>Xem {passed.length - 3} mốc trước đó</summary><ol className={styles.ladder}>{rows(passed.slice(3))}</ol></details> : null}
        </>
      ) : null}
      <p className={styles.note}>Hoa hồng thực tế cộng dồn từ mọi tệp đã nhập, gồm cả đơn đang chờ.</p>
    </section>
  );
}
