import { Download } from "lucide-react";
import { incomeExportUrl, loadCashflow, type Cashflow } from "@/lib/api";
import { currentMonth, formatMoney, integer, withheldText } from "@/lib/format";
import { useApi } from "@/lib/use-api";
import { LoadError, Skeleton } from "@/components/ui";
import bars from "./account-contribution.module.css";
import styles from "./cash-by-month.module.css";

const SHOWN = 12;

/** What arrived in each month, by settlement date: the figure to hold against the bank statement. */
export function CashByMonth({ accounts }: { accounts: string[] }) {
  const { data, error, loading, retry } = useApi<Cashflow>(`cashflow:${JSON.stringify(accounts)}`, () => loadCashflow(accounts), "Không thể tải tiền nhận theo tháng.");
  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data) return <Skeleton rows={3} label="Đang tải tiền nhận theo tháng" />;
  const months = data.months.slice(0, SHOWN);
  const top = Math.max(...months.map((row) => row.received), 0);
  const years = [...new Set(data.months.map((row) => row.month.slice(0, 4)))].map((year) => {
    const rows = data.months.filter((row) => row.month.startsWith(year));
    return { year, commission: rows.reduce((sum, row) => sum + row.commission, 0), received: rows.reduce((sum, row) => sum + row.received, 0) };
  });
  return (
    <div data-testid="cash-by-month">
      {months.length ? (
        <ol className={bars.list} aria-label="Tiền đã nhận theo tháng quyết toán">
          {months.map((row) => (
            <li key={row.month}>
              <strong>Tháng {row.month.slice(5)}/{row.month.slice(0, 4)}{row.month === currentMonth() ? " (đến nay)" : ""}</strong>
              <span className={bars.value}><strong>{formatMoney(row.received)}</strong><small>{integer.format(row.lines)} dòng</small>{withheldText(row.commission, row.received) ? <small>{withheldText(row.commission, row.received)}</small> : null}</span>
              <span className={bars.track} aria-hidden="true"><span style={{ width: `${top > 0 ? Math.max(0, row.received / top) * 100 : 0}%` }} /></span>
            </li>
          ))}
        </ol>
      ) : <p className={styles.note}>Chưa có dòng đã quyết toán nào kèm ngày trong các tệp đã nhập.</p>}
      {years.length ? (
        <section className={styles.years} aria-labelledby="income-years">
          <h3 id="income-years">Thu nhập theo năm</h3>
          <ul>
            {years.map(({ year, commission, received }) => (
              <li key={year}>
                <strong>Năm {year}</strong>
                <dl>
                  <div><dt>Hoa hồng trước khi trừ</dt><dd>{formatMoney(commission)}</dd></div>
                  <div><dt>TikTok đã trừ (thuế, hoàn tiền)</dt><dd>{formatMoney(commission - received)}</dd></div>
                  <div><dt>Đã nhận</dt><dd>{formatMoney(received)}</dd></div>
                </dl>
                <a className={styles.download} href={incomeExportUrl(accounts, year)}><Download size={17} aria-hidden="true" />Tải Excel {year}</a>
              </li>
            ))}
          </ul>
          <p className={styles.note}>Dùng để tự đối chiếu. Khi kê khai thuế, hãy lấy số trên chứng từ khấu trừ của TikTok.</p>
        </section>
      ) : null}
      <p className={styles.note}>
        Tính theo ngày quyết toán, không phải ngày đặt đơn, nên không đổi theo khoảng ngày hay trạng thái đang lọc. Chỉ gồm đơn có trong tệp đã nhập{data.months.length > SHOWN ? `, ${SHOWN} tháng gần nhất có tiền về` : ""}.
        {data.undated.lines ? ` Ngoài ra ${integer.format(data.undated.lines)} dòng đã quyết toán nhưng thiếu ngày: ${formatMoney(data.undated.received)}.` : ""}
      </p>
    </div>
  );
}
