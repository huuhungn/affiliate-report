"use client";

import { useState, type ChangeEvent, type FormEvent } from "react";
import Link from "next/link";
import { Copy, Save, Sigma, Target, Trash2 } from "lucide-react";
import { CurrentUser, copyPreviousTargets, deleteTarget, loadMonthlyKpi, loadTargets, saveTarget } from "@/lib/api";
import { UrlFilters } from "@/components/filters";
import { LoadError, Skeleton, canWrite, isOwner } from "@/components/ui";
import { EmptyState } from "@/components/ui-system";
import { refreshApi, useApi } from "@/lib/use-api";
import { errorMessage, formatMoney, integer, lastDayOfMonth, paceTone, targetPercent, vietnamToday } from "@/lib/format";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import { caretAfterGrouping, groupDigits, parseDraft, targetPace } from "@/lib/target-draft";
import { AccountIdentity } from "@/components/account-identity";
import type { AccountDirectory } from "@/lib/account-directory";
import styles from "./targets.module.css";

function previousMonthOf(month: string) {
  const [year, monthNumber] = month.split("-").map(Number);
  const previous = new Date(year, monthNumber - 2, 1);
  return `${previous.getFullYear()}-${String(previous.getMonth() + 1).padStart(2, "0")}`;
}

function monthLabel(month: string) {
  const [year, monthNumber] = month.split("-");
  return `${monthNumber}/${year}`;
}

const viDay = (day: string) => day.split("-").reverse().join("/");

/** `savedOver` is the loaded data a finished save outdated: the text stays up until the reload replaces it, then gives way. */
type Draft = { text: string; savedOver?: object };
type Message = { tone: "success" | "danger"; text: string };

export function TargetsPage({ user, filters, accounts, directory }: { user: CurrentUser; filters: UrlFilters; accounts: string[]; directory: AccountDirectory }) {
  // Only what the user typed and has not saved yet, per month: a reload or another row's save never touches it.
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [saving, setSaving] = useState("");
  const amountsAreHidden = useAmountsHidden();
  const [copying, setCopying] = useState(false);
  const [rowMessages, setRowMessages] = useState<Record<string, Message>>({});
  const [copyMessage, setCopyMessage] = useState<Message | null>(null);
  const [focusedAccount, setFocusedAccount] = useState("");
  const { month, start, end } = filters;
  const { data, error, loading, retry } = useApi(
    `targets:${JSON.stringify([month, filters.accounts, start, end])}`,
    async () => {
      const [targets, monthly] = await Promise.all([loadTargets(month), loadMonthlyKpi({ accounts: filters.accounts, start, end })]);
      return { targets: targets.items, kpi: monthly.items.filter((row) => row.month.slice(0, 7) === month) };
    },
    "Không thể tải mục tiêu.",
  );
  // No account, nothing to set a KPI for: not even the overall one.
  if (!accounts.length) {
    return (
      <EmptyState
        icon={Target}
        title="Chưa có tài khoản để đặt mục tiêu"
        description={isOwner(user) ? "Tạo tài khoản TikTok trước, rồi đặt KPI hoa hồng mỗi ngày." : "Liên hệ chủ sở hữu để được cấp tài khoản, rồi đặt mục tiêu."}
        action={isOwner(user) ? <Link className="button-link" href="/accounts">Tạo tài khoản đầu tiên</Link> : null}
      />
    );
  }
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={1} tall label="Đang tải mục tiêu" />;

  const writable = canWrite(user);
  // An amount nobody can read is not edited, saved or removed either.
  const editable = writable && !amountsAreHidden;
  const scopedAccounts = filters.accounts.length ? accounts.filter((account) => filters.accounts.includes(account)) : accounts;
  const allowedAccounts = user.role === "owner" ? ["ALL", ...scopedAccounts] : scopedAccounts;
  const previousMonth = previousMonthOf(month);
  // The rows count only this month's part of the range, so the pace does too.
  const monthStart = `${month}-01`;
  const monthEnd = lastDayOfMonth(month);
  const from = start > monthStart ? start : monthStart;
  const to = end < monthEnd ? end : monthEnd;
  const pace = targetPace(from, to, vietnamToday());
  const monthDays = Number(monthEnd.slice(8));
  const saved = new Map(data.targets.map((target) => [target.account, target.daily_target_commission]));
  const kpiMap = new Map(data.kpi.map((row) => [row.account, row]));
  const mobileAccount = allowedAccounts.includes(focusedAccount) ? focusedAccount : allowedAccounts[0] ?? "";
  const accountsWithKpi = accounts.filter((account) => saved.get(account));
  const accountsTotal = accountsWithKpi.reduce((total, account) => total + (saved.get(account) ?? 0), 0);

  const draftKey = (account: string) => `${month}:${account}`;
  const setDraft = (account: string, text: string) => {
    const key = draftKey(account);
    const others = <T,>(all: Record<string, T>) => Object.fromEntries(Object.entries(all).filter(([name]) => name !== key));
    // Back at the saved KPI there is nothing left to save, so a later change from another device shows again.
    const unchanged = parseDraft(text) === (saved.get(account) ?? null);
    setDrafts((all) => (unchanged ? others(all) : { ...all, [key]: { text: groupDigits(text) } }));
    setRowMessages(others);
  };

  function type(account: string, shown: string, event: ChangeEvent<HTMLInputElement>) {
    const input = event.target;
    const grouped = groupDigits(input.value);
    let caret = caretAfterGrouping(input.value, input.selectionStart ?? input.value.length, grouped);
    // Delete in front of a separator removes only the separator, which comes right back: step over it.
    if (grouped === shown && (event.nativeEvent as InputEvent).inputType === "deleteContentForward") caret += 1;
    // Written here and not left to the render, which would put the caret at the end until a later frame moves it back:
    // the next key of a fast typist would land there.
    input.value = grouped;
    input.setSelectionRange(caret, caret);
    setDraft(account, grouped);
  }

  async function save(event: FormEvent, account: string, value: number | null, dirty: boolean) {
    event.preventDefault();
    if (!dirty || saving || !editable) return;
    const key = draftKey(account);
    setSaving(account);
    let message: Message;
    try {
      if (value === null) await deleteTarget(account, month);
      else await saveTarget(account, month, value);
      setDrafts((all) => ({ ...all, [key]: { text: value === null ? "" : groupDigits(String(value)), savedOver: data ?? undefined } }));
      message = { tone: "success", text: value === null ? `Đã xoá KPI/ngày của ${directory.label(account)}.` : `Đã lưu KPI/ngày cho ${directory.label(account)}.` };
      refreshApi();
    } catch (reason) {
      message = { tone: "danger", text: errorMessage(reason, "Không thể lưu mục tiêu.") };
    } finally {
      setSaving("");
    }
    setRowMessages((all) => ({ ...all, [key]: message }));
  }

  async function copyPrevious() {
    setCopying(true);
    setCopyMessage(null);
    try {
      const result = await copyPreviousTargets(month);
      const kept = result.kept.length ? ` Giữ nguyên ${integer.format(result.kept.length)} tài khoản đã có KPI.` : "";
      setCopyMessage({
        tone: "success",
        text: result.copied.length
          ? `Đã chép KPI của ${integer.format(result.copied.length)} tài khoản từ tháng ${monthLabel(result.from_month)}.${kept}`
          : `Tháng ${monthLabel(result.from_month)} không có KPI nào để chép.${kept}`,
      });
      refreshApi();
    } catch (reason) {
      setCopyMessage({ tone: "danger", text: errorMessage(reason, "Không thể chép KPI từ tháng trước.") });
    } finally {
      setCopying(false);
    }
  }

  return (
    <section className={`${styles.page} targets-workflow-page`}>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      <div className={styles.heading}>
        <div>
          <p className="section-label">Mục tiêu hoa hồng mỗi ngày (KPI)</p>
          <h2>Lập mục tiêu tháng {monthLabel(month)}</h2>
          <p className="subtle">
            Tiến độ tính từ {viDay(from)} đến {viDay(to)}{pace.remainingDays && from <= vietnamToday() ? `, còn ${integer.format(pace.remainingDays)} ngày` : ""}.
          </p>
        </div>
        {writable ? (
          <div className={styles.copy}>
            <button className={styles.copyButton} type="button" onClick={() => void copyPrevious()} disabled={copying} aria-describedby="copy-targets-hint"><Copy size={16} aria-hidden="true" /> {copying ? "Đang chép…" : `Chép KPI từ ${monthLabel(previousMonth)}`}</button>
            <small id="copy-targets-hint">Chỉ điền chỗ còn trống, KPI đã nhập được giữ nguyên.</small>
          </div>
        ) : <span className={styles.readOnly}>Chỉ xem</span>}
      </div>
      <p className={`${styles.message} upload-result`} role="status" data-tone={copyMessage?.tone}>{copyMessage?.text ?? ""}</p>

      <div className={styles.mobileAccountPicker} role="group" aria-label="Chọn tài khoản để chỉnh mục tiêu">
        {allowedAccounts.map((account) => <button key={account} type="button" aria-pressed={mobileAccount === account} onClick={() => setFocusedAccount(account)}>{directory.get(account).primary}</button>)}
      </div>

      <div className={styles.planner} role="table" aria-label={`Mục tiêu tháng ${monthLabel(month)}`}>
        <div className={styles.plannerHeader} role="row">
          <span role="columnheader">Tài khoản</span>
          <span role="columnheader">Hoa hồng thực tế</span>
          <span role="columnheader">KPI tháng</span>
          <span role="columnheader">Tiến độ</span>
          <span role="columnheader">KPI/ngày</span>
        </div>
        {allowedAccounts.map((account) => {
          const row = kpiMap.get(account);
          const achievement = row?.target_achievement;
          const key = draftKey(account);
          const current = saved.get(account) ?? null;
          const typed = drafts[key];
          const settled = typed?.savedOver !== undefined;
          const draft = typed && (!settled || typed.savedOver === data) ? typed.text : current === null ? "" : groupDigits(String(current));
          const value = parseDraft(draft);
          const dirty = !settled && value !== current;
          const busy = saving === account;
          const message = rowMessages[key];
          const removing = dirty && value === null;
          const suggestTotal = account === "ALL" && writable && accountsTotal > 0 && value !== accountsTotal && !busy;
          return (
            <div className={`${styles.plannerRow} target-card`} key={account} role="row" data-mobile-active={mobileAccount === account}>
              <div className={styles.accountCell} role="cell">
                <div className={styles.accountIdentity}>
                  <span className={styles.targetIcon}><Target size={16} aria-hidden="true" /></span>
                  <div>
                    <AccountIdentity directory={directory} code={account} />
                    {account === "ALL" ? <span className={styles.accountHint}>Mục tiêu tổng, đặt riêng với từng tài khoản</span> : null}
                  </div>
                </div>
              </div>
              <div className={styles.metricCell} role="cell"><span>Hoa hồng thực tế</span><strong>{formatMoney(row?.actual_commission)}</strong></div>
              <div className={styles.metricCell} role="cell"><span>KPI tháng</span><strong>{formatMoney(row?.monthly_target)}</strong></div>
              <div className={styles.progressCell} role="cell">
                {row?.gap == null ? <span>{current === null ? "Chưa có KPI" : "Chưa có đơn"}</span> : (
                  <>
                    <div><span>Tiến độ</span><strong className="tone-text" data-tone={paceTone(row.pace_achievement, pace.elapsed)}>{targetPercent(achievement)}</strong></div>
                    <progress max={1} value={Math.min(1, Math.max(0, achievement ?? 0))} aria-label={`Tiến độ mục tiêu ${directory.get(account).accessibleName}`} />
                    <span>
                      {row.gap >= 0 ? `Vượt ${formatMoney(row.gap)}` : `Còn thiếu ${formatMoney(-row.gap)}`}
                      {row.gap < 0 && pace.remainingDays ? `, cần ${formatMoney(Math.ceil(-row.gap / pace.remainingDays))}/ngày` : ""}
                    </span>
                  </>
                )}
              </div>
              <div className={styles.editCell} role="cell">
                <form onSubmit={(event) => void save(event, account, value, dirty)}>
                  <label className={styles.targetField}>
                    <span>KPI/ngày</span>
                    <input
                      id={`target-${account}`}
                      inputMode="numeric"
                      autoComplete="off"
                      maxLength={17}
                      value={amountsAreHidden ? "" : draft}
                      placeholder={amountsAreHidden ? "Đang ẩn" : "Chưa đặt"}
                      onChange={(event) => type(account, draft, event)}
                      disabled={!editable}
                      readOnly={busy}
                      aria-label={`KPI ngày ${directory.get(account).accessibleName}`}
                      aria-describedby={`target-hint-${account}`}
                    />
                  </label>
                  {/* aria-disabled, not disabled: saving must not throw keyboard focus back to the top of the page. */}
                  <button className={dirty ? "primary" : undefined} type="submit" aria-disabled={!dirty || Boolean(saving) || !editable || undefined}>
                    {removing ? <Trash2 size={15} aria-hidden="true" /> : <Save size={15} aria-hidden="true" />} {busy ? "Đang lưu…" : removing ? "Xoá KPI" : "Lưu"}
                  </button>
                </form>
                <small id={`target-hint-${account}`}>{value ? `${formatMoney(value * monthDays)} cho ${monthDays} ngày` : removing ? "Lưu ô trống sẽ xoá KPI tháng này." : ""}</small>
                {suggestTotal && editable ? (
                  <button className={styles.suggest} type="button" onClick={() => { setDraft(account, String(accountsTotal)); document.getElementById(`target-${account}`)?.focus(); }}>
                    <Sigma size={14} aria-hidden="true" /> Dùng tổng {integer.format(accountsWithKpi.length)} tài khoản: {formatMoney(accountsTotal)}
                  </button>
                ) : null}
                <small className={styles.rowMessage} role="status" data-tone={message?.tone}>{message?.text ?? ""}</small>
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}
