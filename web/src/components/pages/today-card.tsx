import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { queryString, type FilmNext } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import { formatDay, formatMoney, vietnamToday } from "@/lib/format";
import { shortName } from "@/lib/home-widget";
import type { WidgetCommission } from "@/lib/home-widget";
import { DAYPARTS } from "@/lib/posting-time";
import { useSampleList } from "@/lib/sample-store";
import { accountPriorities, byPriority, countdownText, stillPostable, urgencyCounts, type SampleTask } from "@/lib/samples";
import { commissionRow, latestSellingDay, todayTitle, type TodayPace } from "@/lib/today-card";
import { useNow } from "@/lib/use-now";
import styles from "./today-card.module.css";

/** Two lines a row, so the headline figures stay on a phone's first screen; `alert` adds a third when something is at stake. */
type Row = { key: string; tone: "neutral" | "success" | "warning" | "danger"; value: string; note: string; alert?: string; href: string };

const integer = new Intl.NumberFormat("vi-VN");

/** What needs a look before anything else: the most urgent sample, the last day's commission and what to film or when to post. */
export function TodayCard({ selected, accounts, directory, pace, recent, posting, film, pending }: {
  /** The account filter of the page; empty means every account. */
  selected: string[];
  accounts: string[];
  directory: AccountDirectory;
  pace: TodayPace | null;
  recent: WidgetCommission | undefined;
  posting: { index: number } | null | undefined;
  /** The product to film again; it takes the place of the posting time. */
  film: FilmNext | undefined;
  /** `recent`, `posting` and `film` are still being worked out. */
  pending: boolean;
}) {
  const samples = useSampleList();
  const now = useNow(60_000);
  const scope = selected.length ? selected : accounts;
  const sample = sampleRow(samples ?? [], selected, now, directory);
  const rows: Row[] = sample ? [sample] : [];
  const last = recent ? latestSellingDay(recent.accounts, pace?.own ?? scope) : null;
  const commission = commissionRow(last, pace, vietnamToday(now.getTime()), pending);
  if (commission) {
    const { day, ...row } = commission;
    rows.push({
      key: "commission",
      ...row,
      href: day ? `/orders${queryString({ start: day, end: day, account: pace?.own ?? selected })}` : "/targets",
    });
  }
  if (film) {
    const account = scope.length > 1 ? ` · ${directory.label(film.account)}` : "";
    rows.push({
      key: "film",
      tone: "neutral",
      value: `Quay lại: ${shortName(film.product_name)}`,
      note: `Mức giữa ${formatMoney(film.per_video)}/video · nghỉ ${integer.format(film.rested)} ngày tính đến ${formatDay(film.data_to).slice(0, 5)}${account}`,
      href: `/analytics${queryString({ tab: "commerce", account: selected.length === 1 ? selected[0] : undefined })}#quay-lai`,
    });
  } else if (posting) {
    rows.push({
      key: "posting",
      tone: "neutral",
      value: DAYPARTS[posting.index],
      note: "Buổi đăng từng bán tốt",
      href: `/analytics${queryString({ tab: "commerce", account: selected.length === 1 ? selected[0] : undefined })}`,
    });
  }
  if (!rows.length && !pending) return null;
  return (
    <section className={styles.today} aria-labelledby="today-title" data-testid="today-card">
      <h2 id="today-title" className={styles.title}>{todayTitle(now.getTime())}</h2>
      <ul className={styles.rows} aria-busy={pending || undefined}>
        {rows.map((row) => (
          <li key={row.key}>
            <Link className={styles.row} href={row.href} data-key={row.key} data-tone={row.tone}>
              <span className={styles.text}>
                <strong>{row.value}</strong>
                <span className={styles.note}>{row.note}</span>
                {row.alert ? <span className={styles.alert}>{row.alert}</span> : null}
              </span>
              <ChevronRight size={18} aria-hidden="true" />
            </Link>
          </li>
        ))}
        {/* Holds the room of the rows still to come, so the page below does not jump. */}
        {pending ? [0, 1].map((index) => <li key={index} className={styles.pending} aria-hidden="true" />) : null}
      </ul>
    </section>
  );
}

/** Samples overdue or due within 3 days, in the dashboard's account scope: a video deadline comes first. */
function sampleRow(samples: readonly SampleTask[], selected: string[], now: Date, directory: AccountDirectory): Row | null {
  const scoped = selected.length ? samples.filter((task) => selected.includes(task.account)) : samples;
  // Past the late-posting window a sample cannot be saved any more, so it stops calling for attention here.
  const postable = scoped.filter((task) => stillPostable(task, now));
  const counts = urgencyCounts(postable, now);
  const hot = counts.overdue + counts.urgent;
  if (!hot) return null;
  const next = [...postable].sort(byPriority)[0];
  const risky = accountPriorities(scoped, now).filter((entry) => entry.atRisk).map((entry) => directory.label(entry.account));
  return {
    key: "samples",
    tone: counts.overdue ? "danger" : "warning",
    value: `${integer.format(hot)} hàng mẫu cần trả gấp`,
    note: `${countdownText(new Date(next.deadline_at), now)} · ${next.product_name} (${directory.label(next.account)})`,
    alert: risky.length ? `${risky.join(", ")} có thể bị khoá quyền xin mẫu` : undefined,
    // The board filters one account at a time, so a single-account scope carries over.
    href: selected.length === 1 ? `/samples?account=${encodeURIComponent(selected[0])}` : "/samples",
  };
}
