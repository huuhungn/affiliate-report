"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Alert } from "@/components/ui-system";
import type { DataRange } from "@/lib/api";
import styles from "./data-range-hint.module.css";

const dayLabel = (iso: string) => iso.split("-").reverse().join("/");

// The viewed date range is empty: say where the imported orders are and offer to jump there.
// The range itself comes from the API (computed in Python for the same accounts and statuses).
export function DataRangeHint({ range, className }: { range: DataRange | null | undefined; className?: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const first = range?.first_order_date;
  const last = range?.last_order_date;
  if (!first || !last) return null;

  const query = new URLSearchParams(params.toString());
  query.set("start", first);
  query.set("end", last);
  query.set("month", last.slice(0, 7));
  query.delete("page");

  return (
    <Alert
      className={className}
      title="Khoảng ngày này chưa có đơn"
      actions={<Link className={`button-link ${styles.action}`} href={`${pathname}?${query.toString()}`}>Xem khoảng có dữ liệu</Link>}
    >
      {first === last ? `Đơn đã nhập chỉ có ngày ${dayLabel(first)}.` : `Đơn đã nhập có từ ${dayLabel(first)} đến ${dayLabel(last)}.`}
    </Alert>
  );
}
