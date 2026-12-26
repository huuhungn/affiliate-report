"use client";

import { useState } from "react";
import { BellRing } from "lucide-react";
import { DENIED, usePermissionProblem } from "@/components/pages/sample-reminders";
import type { AccountDirectory } from "@/lib/account-directory";
import { androidNotifications, type LocalNotificationsPlugin } from "@/lib/android-native";
import { errorMessage } from "@/lib/format";
import { bestOrderHour, hourRange } from "@/lib/order-hours";
import { liveReminders, setLiveReminder, syncLiveReminders } from "@/lib/reminders";
import styles from "./analytics.module.css";

/** Under this many orders with a time, the best hour can easily move with the next file. */
const FEW_ORDERS = 20;
const HOURS = Array.from({ length: 24 }, (_, hour) => hour);

type Props = { cells: readonly { hour: number; orders: number }[]; directory: AccountDirectory };

/** Android only: a daily reminder before an account's LIVE hour. `accounts` is the panel's filter; [] is all of them. */
export function LiveReminderControl({ accounts, ...props }: Props & { accounts: readonly string[] }) {
  // Only rendered once the figures are in, which never happens during the static export: `window` is there.
  const plugin = androidNotifications();
  if (!plugin) return null;
  if (accounts.length > 1) return <p className={styles.liveNote}>Chọn một tài khoản hoặc tất cả tài khoản để đặt nhắc LIVE.</p>;
  const account = accounts[0] ?? "";
  if (account && !props.directory.items.some((item) => item.code === account && item.active)) return null;
  return <AccountReminder key={account} plugin={plugin} account={account} {...props} />;
}

function AccountReminder({ plugin, account, cells, directory }: Props & { plugin: LocalNotificationsPlugin; account: string }) {
  const [saved, setSaved] = useState(() => liveReminders().find((item) => item.account === account)?.hour ?? null);
  const [picked, setPicked] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = usePermissionProblem(plugin, saved !== null);
  const best = bestOrderHour(cells);
  const hour = saved ?? picked ?? best?.hour ?? 20;

  async function apply(next: number | null) {
    setBusy(true);
    setProblem("");
    try {
      if (await setLiveReminder(account, next) === "denied") {
        setProblem(DENIED);
        return;
      }
      setPicked(next ?? hour);
      setSaved(next);
      await syncLiveReminders(directory.items, new Date());
    } catch (reason) {
      setProblem(errorMessage(reason, "Chưa đặt được thông báo nhắc."));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.liveReminder} role="group" aria-label="Nhắc giờ LIVE">
      <div className={styles.liveRow}>
        <label className={styles.liveSwitch}>
          <input type="checkbox" role="switch" checked={saved !== null} disabled={busy} onChange={(event) => void apply(event.target.checked ? hour : null)} />
          <BellRing size={16} aria-hidden="true" />
          <span>Nhắc LIVE trước khung này 15 phút</span>
        </label>
        <select aria-label="Khung giờ LIVE" value={hour} disabled={busy} onChange={(event) => {
          const next = Number(event.target.value);
          if (saved === null) setPicked(next);
          else void apply(next);
        }}>
          {HOURS.map((value) => <option key={value} value={value}>{hourRange(value)}</option>)}
        </select>
      </div>
      <p>
        {best
          ? `Gợi ý ${hourRange(best.hour)}: đông đơn nhất khi cộng cả tuần, ${best.orders.toLocaleString("vi-VN")} trên ${best.total.toLocaleString("vi-VN")} đơn có giờ đặt.${best.total < FEW_ORDERS ? " Số đơn còn ít nên gợi ý này chưa chắc." : ""}`
          : "Chưa có đơn có giờ đặt trong phạm vi này để gợi ý, bạn tự chọn giờ."}
        {` ${saved === null ? "Khi bật, báo" : "Báo"} mỗi ngày lúc ${String((hour + 23) % 24).padStart(2, "0")}:45 (giờ Việt Nam) cho ${account ? directory.get(account).primary : "tất cả tài khoản"}, Android có thể báo trễ. Đăng xuất sẽ xoá nhắc.`}
      </p>
      {problem ? <p className={styles.liveProblem} role="alert">{problem}</p> : null}
    </div>
  );
}
