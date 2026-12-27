"use client";

import { useEffect, useRef, useState } from "react";
import { loadSampleCheck, whenHistoryLoaded, type SampleCheck } from "@/lib/api";
import { integer, vietnamToday } from "@/lib/format";
import { verdictText } from "@/lib/sample-check-text";
import { productNameKey, productNamesFromText, textWithoutName, type SampleTask } from "@/lib/samples";
import { useApi } from "@/lib/use-api";
import { Button } from "@/components/ui-system";
import styles from "./samples.module.css";

const SHOWN = 10;
/** The history is asked once typing rests this long, not at every letter. */
const DEBOUNCE_MS = 400;
const flagged = (check: SampleCheck) => check.verdict === "refused" || check.verdict === "nothing";

/** How each pasted product did before. An extra: while it loads, or when it fails, it shows nothing. */
export function SampleCheckList({ text, onText, items, now, disabled }: { text: string; onText: (text: string) => void; items: readonly SampleTask[]; now: Date; disabled: boolean }) {
  const [settled, setSettled] = useState(text);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(text), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  const names = productNamesFromText(settled);
  const keys = [...new Set(names.map(productNameKey))];
  const wanted = new Set(keys);
  const returned = items.flatMap((task) => (task.status === "posted" && task.posted_at && wanted.has(productNameKey(task.product_name))
    ? [{ account: task.account, product_name: task.product_name, posted_day: vietnamToday(Date.parse(task.posted_at)) }]
    : []));
  const today = vietnamToday(now.getTime());
  const { data, stale } = useApi<SampleCheck[]>(
    `sample-check:${JSON.stringify([keys, returned, today])}`,
    async () => {
      if (!keys.length) return [];
      await whenHistoryLoaded();
      return loadSampleCheck(names, returned, today);
    },
    "",
    { keepScope: "sample-check" },
  );
  // The answer may be that of an earlier text: only names still pasted are shown, spelled as they are now.
  const typed = new Map(productNamesFromText(text).map((name) => [productNameKey(name), name]));
  const checks = (data ?? []).filter((check) => typed.has(productNameKey(check.name)));
  const listed = [...checks.filter(flagged), ...checks.filter((check) => !flagged(check))];
  const doubtful = checks.filter(flagged).length;
  // Spoken only for an answer about the text as it is now: names not checked yet must not be told "nothing to reconsider".
  // The list itself is not a live region.
  const answered = text === settled && !stale;
  const summary = !answered || !checks.length ? "" : doubtful ? `${integer.format(doubtful)} sản phẩm nên cân nhắc, xem dưới ô tên.` : "Đã xem lịch sử, không có sản phẩm nào cần cân nhắc.";
  const boxRef = useRef<HTMLDivElement>(null);

  return (
    <>
      <p className="sr-only" role="status">{summary}</p>
      <div ref={boxRef} tabIndex={-1} role="group" aria-label="Đối chiếu lịch sử bán">
        {listed.length ? (
          // Focusable, so a keyboard can scroll it.
          <ul className={styles.checks} tabIndex={0} aria-label="Lịch sử bán của các sản phẩm vừa dán">
            {listed.slice(0, SHOWN).map((check) => {
              const key = productNameKey(check.name);
              const name = typed.get(key)!;
              return (
                <li key={key} data-verdict={check.verdict}>
                  <strong title={name}>{name}</strong>
                  <span>{verdictText(check, today)}</span>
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
