"use client";

import { useDeferredValue, useEffect, useRef, useState } from "react";
import { loadSampleCheck, whenHistoryLoaded, type SampleCheck } from "@/lib/api";
import { formatMoney, integer, percent, vietnamToday } from "@/lib/format";
import { parseDayKey, productNameKey, productNamesFromText, shortDate, textWithoutName, type SampleTask } from "@/lib/samples";
import { useApi } from "@/lib/use-api";
import { Button } from "@/components/ui-system";
import styles from "./samples.module.css";

const SHOWN = 10;
const flagged = (check: SampleCheck) => check.verdict === "refused" || check.verdict === "nothing";

function verdictText(check: SampleCheck) {
  if (check.verdict === "refused") return `Cân nhắc: ${integer.format(check.lost)}/${integer.format(check.decided)} dòng đơn đã có kết quả bị huỷ hoặc hoàn, mức chung ${percent(check.usual_lost)}.`;
  if (check.verdict === "nothing") return `Đã trả ${integer.format(check.empty_samples)} mẫu, chưa thấy đơn nào trong 30 ngày sau mỗi lần trả.`;
  if (check.verdict === "sells") return `Từng bán ${integer.format(check.orders)} đơn, hoa hồng ${formatMoney(check.commission)}${check.last_order ? `, đơn gần nhất ${shortDate(parseDayKey(check.last_order)!)}` : ""}.`;
  return check.orders ? `Mới có ${integer.format(check.orders)} đơn, chưa đủ để kết luận.` : "Chưa có đơn nào trùng tên trong tệp đã nhập.";
}

/** How each pasted product did before. An extra: while it loads, or when it fails, it shows nothing. */
export function SampleCheckList({ text, onText, items, now, disabled }: { text: string; onText: (text: string) => void; items: readonly SampleTask[]; now: Date; disabled: boolean }) {
  const deferred = useDeferredValue(text);
  const names = productNamesFromText(deferred);
  const keys = [...new Set(names.map(productNameKey))];
  const wanted = new Set(keys);
  const returned = items.flatMap((task) => (task.status === "posted" && task.posted_at && wanted.has(productNameKey(task.product_name))
    ? [{ account: task.account, product_name: task.product_name, posted_day: vietnamToday(Date.parse(task.posted_at)) }]
    : []));
  const today = vietnamToday(now.getTime());
  const { data } = useApi<SampleCheck[]>(
    `sample-check:${JSON.stringify([keys, returned, today])}`,
    async () => {
      if (!keys.length) return [];
      await whenHistoryLoaded();
      return loadSampleCheck(names, returned, today);
    },
    "",
    { keepScope: "sample-check" },
  );
  // The answer may be that of the text a keystroke ago: only names still pasted are shown, spelled as they are now.
  const typed = new Map(productNamesFromText(text).map((name) => [productNameKey(name), name]));
  const checks = (data ?? []).filter((check) => typed.has(productNameKey(check.name)));
  const listed = [...checks.filter(flagged), ...checks.filter((check) => !flagged(check))];
  const doubtful = checks.filter(flagged).length;
  const summary = doubtful ? `${integer.format(doubtful)} sản phẩm nên cân nhắc, xem dưới ô tên.` : checks.length ? "Đã xem lịch sử, không có sản phẩm nào cần cân nhắc." : "";
  // Spoken once the typing rests, and only when the sentence changes; the list itself is not a live region.
  const [said, setSaid] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setSaid(summary), 700);
    return () => clearTimeout(timer);
  }, [summary]);
  const boxRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <p className="sr-only" role="status">{said}</p>
      <div ref={boxRef} tabIndex={-1}>
        {listed.length ? (
          // Focusable, so a keyboard can scroll it.
          <ul className={styles.checks} tabIndex={0} aria-label="Lịch sử bán của các sản phẩm vừa dán">
            {listed.slice(0, SHOWN).map((check) => {
              const key = productNameKey(check.name);
              const name = typed.get(key)!;
              return (
                <li key={key} data-verdict={check.verdict}>
                  <strong title={name}>{name}</strong>
                  <span>{verdictText(check)}</span>
                  {flagged(check) ? (
                    // The button leaves with its line, so the focus stays on the list.
                    <Button size="sm" disabled={disabled} aria-label={`Bỏ khỏi danh sách: ${name}`} onClick={() => { boxRef.current?.focus({ preventScroll: true }); onText(textWithoutName(text, key)); }}>Bỏ khỏi danh sách</Button>
                  ) : null}
                </li>
              );
            })}
            {listed.length > SHOWN ? <li>và {integer.format(listed.length - SHOWN)} sản phẩm khác</li> : null}
          </ul>
        ) : null}
      </div>
    </>
  );
}
