import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";
import styles from "./row-link.module.css";

/** Class for the row or cell a RowLink stretches over. */
export const rowLinkHost = styles.host;

/**
 * Drill-down link on a ranked row's label; its hit area covers the nearest `rowLinkHost`. Renders the label alone without
 * `href`. With `onOpen` a plain press opens a dialog instead; a middle click or Ctrl/Cmd press still follows the link.
 */
export function RowLink({ href, label, onOpen, children }: { href: string | undefined; label: string; onOpen?: (link: HTMLAnchorElement) => void; children: ReactNode }) {
  if (!href) return <>{children}</>;
  const open = onOpen && ((event: MouseEvent<HTMLAnchorElement>) => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    onOpen(event.currentTarget);
  });
  return <Link className={styles.link} href={href} aria-label={label} aria-haspopup={onOpen ? "dialog" : undefined} onClick={open}>{children}</Link>;
}
