import clsx from "clsx";
import { CommissionCalendar } from "@/components/commission-calendar";
import { LoadError } from "@/components/ui";
import { Badge } from "@/components/ui-system";
import { periodOrdersHref } from "@/lib/api";
import { formatDay, formatMoney, integer } from "@/lib/format";
import type { StreakModel, StreakRecord, StreakRow, StreakRun } from "@/lib/streaks";
import { formatCount } from "@/lib/trend";
import styles from "./dashboard.module.css";

const days = (value: number) => `${integer.format(value)} ngày`;
const monthLabel = (period: string) => `Tháng ${period.slice(5)}/${period.slice(0, 4)}`;

/** One line for the collapsed widget header and the screen readers' summary. */
export function streakHint(model: StreakModel) {
  if (model.status === "empty") return "Cần ít nhất 2 ngày có đơn";
  return `Chuỗi hiện tại ${days(model.currentStreak?.length ?? 0)}`;
}

function RecordRow({ label, value, when, record }: { label: string; value: string; when: string; record: StreakRecord | null }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        {record ? (
          <>
            <span>{value}</span>
            <small>{when}</small>
            {record.isNew ? <Badge tone="success" className={styles.recordBadge}>Kỷ lục mới</Badge> : null}
          </>
        ) : <span>—</span>}
      </dd>
    </div>
  );
}

function RunRow({ label, run, fallback }: { label: string; run: StreakRun | null; fallback: string }) {
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <span>{days(run?.length ?? 0)}</span>
        <small>{run ? (run.length === 1 ? formatDay(run.end) : `${formatDay(run.start)} – ${formatDay(run.end)}`) : fallback}</small>
      </dd>
    </div>
  );
}

/** `model` is null while the last twelve months are still being read. */
export function StreaksCard({ model, days: rows, filters, error, onRetry }: { model: StreakModel | null; days: readonly StreakRow[]; filters: { accounts: string[]; statuses: string[] }; error: string; onRetry: () => void }) {
  return (
    <article className={clsx(styles.surface, styles.secondaryPanel)} aria-labelledby="streaks-title" data-testid="dashboard-streaks">
      <div className={styles.panelHeading}><div><p className={styles.sectionLabel}>Nhịp bán hàng</p><h2 id="streaks-title">Chuỗi ngày và kỷ lục</h2></div></div>
      {!model ? (
        error ? <LoadError inline message={error} onRetry={onRetry} /> : <div className={styles.streakPending} role="status" aria-busy="true" aria-label="Đang tính chuỗi ngày và kỷ lục" />
      ) : model.status === "empty" ? (
        <p className={styles.empty} data-testid="streaks-empty">
          Cần ít nhất 2 ngày có đơn trong 12 tháng gần nhất để tính chuỗi ngày và kỷ lục; hiện có {integer.format(model.activeDays)} ngày có đơn.
        </p>
      ) : (
        <>
          <div className={styles.streakBody}>
            <section aria-labelledby="streak-run-title">
              <h3 id="streak-run-title">Chuỗi ngày có đơn</h3>
              <dl className={styles.streakList}>
                <RunRow label="Chuỗi hiện tại" run={model.currentStreak} fallback={`Ngày ${formatDay(model.latestDay)} không có đơn`} />
                <RunRow label="Chuỗi dài nhất" run={model.longestStreak} fallback="—" />
              </dl>
            </section>
            <section aria-labelledby="streak-record-title">
              <h3 id="streak-record-title">Kỷ lục cá nhân</h3>
              <dl className={styles.streakList}>
                <RecordRow label="Ngày nhiều hoa hồng nhất" record={model.bestCommissionDay} value={formatMoney(model.bestCommissionDay?.value)} when={formatDay(model.bestCommissionDay?.period)} />
                <RecordRow label="Tháng nhiều hoa hồng nhất" record={model.bestCommissionMonth} value={formatMoney(model.bestCommissionMonth?.value)} when={monthLabel(model.bestCommissionMonth?.period ?? "")} />
                <RecordRow label="Ngày nhiều đơn nhất" record={model.bestOrdersDay} value={formatCount(model.bestOrdersDay?.value)} when={formatDay(model.bestOrdersDay?.period)} />
              </dl>
            </section>
          </div>
          <p className={styles.trendNote}>
            Một ngày tính vào chuỗi khi có ít nhất 1 đơn. Ngày nghỉ: mỗi 7 ngày liền được một ngày không có đơn mà chuỗi không đứt (ngày đó không tính vào độ dài); ngày chưa nhập dữ liệu vẫn làm đứt chuỗi. Tính đến ngày có dữ liệu gần nhất ({formatDay(model.latestDay)}), theo tài khoản và trạng thái đang lọc. Kỷ lục xét trong 12 tháng gần nhất, không phụ thuộc khoảng ngày đang xem.
          </p>
          <CommissionCalendar rows={rows} recordDay={model.bestCommissionDay?.period} dayHref={(date) => periodOrdersHref(date, "day", { accounts: filters.accounts, statuses: filters.statuses })} />
        </>
      )}
    </article>
  );
}
