import Link from "next/link";
import { ChevronRight } from "lucide-react";
import { queryString } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import { formatDay, formatMoney } from "@/lib/format";
import type { WidgetCommission } from "@/lib/home-widget";
import { DAYPARTS } from "@/lib/posting-time";
import { useSampleList } from "@/lib/sample-store";
import { accountPriorities, byPriority, countdownText, stillPostable, urgencyCounts, type SampleTask } from "@/lib/samples";
import { latestSellingDay, todayTitle } from "@/lib/today-card";
import { useNow } from "@/lib/use-now";
import styles from "./today-card.module.css";

/** Two lines a row, so the headline figures stay on a phone's first screen; `alert` adds a third when something is at stake. */
type Row = { key: string; tone: "neutral" | "success" | "warning" | "danger"; value: string; note: string; alert?: string; href: string };

const integer = new Intl.NumberFormat("vi-VN");

/** What needs a look before anything else: the most urgent sample, the last day's commission and when to post. */
export function TodayCard({ selected, accounts, directory, pace, recent, posting, pending }: {
  /** The account filter of the page; empty means every account. */
  selected: string[];
  accounts: string[];
  directory: AccountDirectory;
  /** What this month needs per remaining day; `own` names the accounts when only those with a target of their own count. */
  pace: { perDay: number; own: string[] | null } | null;
  recent: WidgetCommission | undefined;
  posting: { index: number } | null | undefined;
  /** `recent` and `posting` are still being worked out. */
  pending: boolean;
}) {
  const samples = useSampleList();
  const now = useNow(60_000);
  const scope = selected.length ? selected : accounts;
  const sample = sampleRow(samples ?? [], selected, now, directory);
  const rows: Row[] = sample ? [sample] : [];
  const last = recent ? latestSellingDay(recent.accounts, pace?.own ?? scope) : null;
  if (last) {
    const reached = pace !== null && last.commission >= pace.perDay;
    rows.push({
      key: "commission",
      tone: pace === null ? "neutral" : reached ? "success" : "warning",
      value: `${formatMoney(last.commission)} ngày ${formatDay(last.day).slice(0, 5)}`,
      note: pace === null ? "Hoa hồng ngày gần nhất có đơn" : [
        pace.perDay <= 0 ? "Đã đủ mục tiêu tháng" : `${reached ? "Đạt mức" : "Cần"} ${formatMoney(pace.perDay)}/ngày`,
        pace.own ? `${integer.format(pace.own.length)} tài khoản có mục tiêu` : "",
      ].filter(Boolean).join(" · "),
      href: `/orders${queryString({ start: last.day, end: last.day, account: pace?.own ?? selected })}`,
    });
  }
  if (posting) {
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
