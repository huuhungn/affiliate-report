import dynamic from "next/dynamic";
import { useRef, useState } from "react";
import { CalendarCheck, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui-system";
import type { AccountFreshness } from "@/lib/api";
import { justFinishedMonth } from "@/lib/format";
import styles from "./month-recap.module.css";

export const MonthRecapDialog = dynamic(() => import("./month-recap-dialog").then((module) => module.MonthRecapDialog), { ssr: false });

/** The last month whose invitation was closed (YYYY-MM), so the next month invites again. */
const SEEN_KEY = "ar.monthRecap.seen";

function seenMonth() {
  try {
    return localStorage.getItem(SEEN_KEY);
  } catch {
    return null;
  }
}

export type MonthRecapScope = {
  /** What the figures are read for. */
  accounts: string[];
  /** The page's own account choice; empty means every account. */
  selectedAccounts: string[];
  accountLabels: string[];
  accountLabel: (account: string) => string;
  /** The page filters by order status, which a recap never does. */
  statusFiltered: boolean;
};

/** In the first seven days of a month, the month before is offered until its recap was seen or the offer closed. */
export function useRecapInvitation(freshness: AccountFreshness[]) {
  const [seen, setSeen] = useState(seenMonth);
  const month = justFinishedMonth();
  const invited = month !== null && month !== seen && freshness.some((account) => (account.latest_order_date ?? "") >= `${month}-01`);
  const markSeen = () => {
    if (!invited) return;
    try {
      localStorage.setItem(SEEN_KEY, month);
    } catch {
      // Private mode: the invitation just comes back on the next load.
    }
    setSeen(month);
  };
  // December ends the year with it: that invitation is to the whole year, and the month is one button away.
  return { month, year: invited && month.endsWith("-12") ? month.slice(0, 4) : null, invited, markSeen };
}

/** The way into the recap of a finished month; while invited, the button itself names it. */
export function MonthRecapEntry({ invitation: { month, year, invited, markSeen }, onOpen }: { invitation: ReturnType<typeof useRecapInvitation>; onOpen: () => void }) {
  const entry = useRef<HTMLSpanElement>(null);

  return (
    <span ref={entry} className={styles.entry} data-invited={invited || undefined}>
      <Button type="button" tone="quiet" aria-haspopup="dialog" leading={<CalendarCheck size={17} aria-hidden="true" />} onClick={onOpen}>
        {year ? `Xem tổng kết năm ${year}` : invited ? `Xem tổng kết tháng ${Number(month!.slice(5))}` : "Tổng kết tháng"}
      </Button>
      {invited ? (
        // This button goes away under the keyboard, so the focus moves to the one that stays.
        <IconButton label="Ẩn lời mời xem tổng kết" onClick={() => { entry.current?.querySelector("button")?.focus(); markSeen(); }}><X size={16} aria-hidden="true" /></IconButton>
      ) : null}
    </span>
  );
}
