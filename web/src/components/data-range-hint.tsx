"use client";

import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { Alert } from "@/components/ui-system";
import type { DataRange } from "@/lib/api";
import styles from "./data-range-hint.module.css";

const dayLabel = (iso: string) => iso.split("-").reverse().join("/");

// The viewed date range is empty: say where the imported orders are and offer to jump there.
// The range itself comes from the API (same accounts and statuses). With `searched` it is the range of the matches.
export function DataRangeHint({ range, searched, className }: { range: DataRange | null | undefined; searched?: boolean; className?: string }) {
  const pathname = usePathname();
  const params = useSearchParams();
  const first = range?.first_order_date;
  const last = range?.last_order_date;
  if (!first || !last) {
    return searched && range ? (
      <Alert className={className} title="Không tìm thấy đơn khớp">
        Không đơn nào khớp ở bất kỳ ngày nào, trong tài khoản và trạng thái đang chọn.
      </Alert>
    ) : null;
  }

  const query = new URLSearchParams(params.toString());
  query.set("start", first);
  query.set("end", last);
  query.set("month", last.slice(0, 7));
  query.delete("page");

  return (
    <Alert
      className={className}
      title={searched ? "Không có đơn khớp trong khoảng ngày này" : "Khoảng ngày này chưa có đơn"}
      actions={<Link className={`button-link ${styles.action}`} href={`${pathname}?${query.toString()}`}>{searched ? "Xem đơn khớp" : "Xem khoảng có dữ liệu"}</Link>}
    >
      {searched
        ? (first === last ? `Đơn khớp nằm ở ngày ${dayLabel(first)}.` : `Đơn khớp có từ ${dayLabel(first)} đến ${dayLabel(last)}.`)
        : (first === last ? `Đơn đã nhập chỉ có ngày ${dayLabel(first)}.` : `Đơn đã nhập có từ ${dayLabel(first)} đến ${dayLabel(last)}.`)}
    </Alert>
  );
}
