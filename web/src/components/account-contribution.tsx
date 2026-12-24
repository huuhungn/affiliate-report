import type { AnalyticsBreakdownRow } from "@/lib/api";
import type { AccountDirectory } from "@/lib/account-directory";
import { AccountIdentity } from "@/components/account-identity";
import { formatMoney, percent } from "@/lib/format";
import styles from "./account-contribution.module.css";

/** Ranked bars in plain HTML: a long account name wraps instead of being cut off, and every value is readable without a pointer. */
export function AccountContribution({ rows, directory }: { rows: AnalyticsBreakdownRow[]; directory: AccountDirectory }) {
  const accounts = rows.filter((row) => row.account);
  const top = Math.max(...accounts.map((row) => row.actual_commission), 0);
  return (
    <ol className={styles.list} aria-label="Đóng góp hoa hồng theo tài khoản">
      {accounts.map((row) => (
        <li key={row.account}>
          <AccountIdentity directory={directory} code={row.account!} />
          <span className={styles.value}><strong>{formatMoney(row.actual_commission)}</strong><small>{percent(row.commission_share)}</small></span>
          <span className={styles.track} aria-hidden="true"><span style={{ width: `${top > 0 ? Math.max(0, row.actual_commission / top) * 100 : 0}%` }} /></span>
        </li>
      ))}
    </ol>
  );
}
