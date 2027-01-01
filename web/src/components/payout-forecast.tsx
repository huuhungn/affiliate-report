import clsx from "clsx";
import type { PayoutForecast } from "@/lib/api";
import { formatMoney, integer, percent } from "@/lib/format";
import styles from "./payout-forecast.module.css";

const windowLabel = ({ from, to }: PayoutForecast["windows"][number]) => (from === 0 ? `${to} ngày tới` : to === null ? `Sau ${from - 1} ngày` : `${from}–${to} ngày nữa`);
/** An estimate to the đồng would claim a precision it does not have. */
export const aboutMoney = (value: number) => (value >= 1_000 ? `~${formatMoney(Math.round(value / 1_000) * 1_000)}` : formatMoney(Math.round(value)));

/** Holds the panel's place while the forecast is computed. */
export function PayoutForecastPending() {
  return <div className={clsx(styles.panel, styles.pending)} role="status" aria-busy="true" aria-label="Đang ước tính tiền sắp về" />;
}

/** When the commission that is still pending should arrive, from how fast and how fully past orders were paid. */
export function PayoutForecastPanel({ forecast }: { forecast: PayoutForecast }) {
  if (!forecast.pending_lines) return null;
  const withheld = forecast.withheld_share ?? 0;
  const slots = [
    ...forecast.windows.map((window) => ({ label: windowLabel(window), lines: window.lines, expected: window.expected, late: false })),
    { label: "Chậm hơn thường lệ", lines: forecast.late.lines, expected: forecast.late.expected, late: true },
  ].filter((slot) => slot.lines);
  return (
    <section className={styles.panel} aria-labelledby="payout-forecast-title" data-testid="payout-forecast">
      <h3 id="payout-forecast-title">Tiền sắp về (ước tính)</h3>
      {forecast.lag_days === null ? (
        <p>Chưa đủ đơn đã quyết toán để ước tính. Phần này tự hiện khi có ít nhất 20 dòng đã nhận tiền, đặt từ 45 đến 180 ngày trước.</p>
      ) : (
        <>
          <dl className={styles.slots}>
            {slots.map((slot) => (
              <div key={slot.label} data-late={slot.late || undefined}>
                <dt>{slot.label}</dt>
                <dd><strong>{aboutMoney(slot.expected)}</strong><small>{integer.format(slot.lines)} dòng</small></dd>
              </div>
            ))}
          </dl>
          <p>
            Tính trên mọi đơn đang chờ của tài khoản đang xem, không theo khoảng ngày hay trạng thái đang lọc. Đơn trước đây thường mất khoảng {integer.format(forecast.lag_days)} ngày để về tiền, mỗi tài khoản tính theo nhịp riêng; số tiền đã trừ phần hay bị huỷ hoặc hoàn{withheld >= 0.01 ? ` và khoảng ${percent(withheld)} TikTok giữ lại ở các đơn vừa quyết toán (thường là thuế)` : ""}.
            {forecast.unknown_lines ? ` ${integer.format(forecast.unknown_lines)} dòng chưa ước tính được.` : ""}
          </p>
        </>
      )}
    </section>
  );
}
