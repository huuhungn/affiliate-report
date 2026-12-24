import dynamic from "next/dynamic";
import { useEffect, useRef, useState } from "react";
import { CalendarCheck, X } from "lucide-react";
import { Button, IconButton } from "@/components/ui-system";
import type { AccountFreshness } from "@/lib/api";
import { justFinishedMonth, previousMonth } from "@/lib/format";
import styles from "./month-recap.module.css";

const MonthRecapDialog = dynamic(() => import("./month-recap-dialog").then((module) => module.MonthRecapDialog), { ssr: false });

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

/** Opens the recap of a finished month. In the first seven days of a month the button itself invites to the one before. */
export function MonthRecap({ freshness, ...scope }: MonthRecapScope & { freshness: AccountFreshness[] }) {
  const [open, setOpen] = useState(false);
  const [seen, setSeen] = useState(seenMonth);
  const entry = useRef<HTMLSpanElement>(null);
  const focusEntry = () => entry.current?.querySelector("button")?.focus();
  const wasOpen = useRef(false);
  useEffect(() => {
    // AppDialog has no trigger of its own, so closing it would leave the keyboard on the page body.
    if (wasOpen.current && !open) focusEntry();
    wasOpen.current = open;
  }, [open]);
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

  return (
    <span ref={entry} className={styles.entry} data-invited={invited || undefined}>
      <Button type="button" tone="quiet" aria-haspopup="dialog" leading={<CalendarCheck size={17} aria-hidden="true" />} onClick={() => setOpen(true)}>
        {invited ? `Xem tổng kết tháng ${Number(month.slice(5))}` : "Tổng kết tháng"}
      </Button>
      {invited ? (
        // This button goes away under the keyboard, so the focus moves to the one that stays.
        <IconButton label="Ẩn lời mời xem tổng kết" onClick={() => { focusEntry(); markSeen(); }}><X size={16} aria-hidden="true" /></IconButton>
      ) : null}
      {open ? <MonthRecapDialog {...scope} lastMonth={previousMonth()} onClose={() => { setOpen(false); markSeen(); }} /> : null}
    </span>
  );
}
