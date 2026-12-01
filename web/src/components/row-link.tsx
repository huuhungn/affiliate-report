import Link from "next/link";
import type { ReactNode } from "react";
import styles from "./row-link.module.css";

/** Class for the row or cell a RowLink stretches over. */
export const rowLinkHost = styles.host;

/** Drill-down link on a ranked row's label; its hit area covers the nearest `rowLinkHost`. Renders the label alone without `href`. */
export function RowLink({ href, label, children }: { href: string | undefined; label: string; children: ReactNode }) {
  if (!href) return <>{children}</>;
  return <Link className={styles.link} href={href} aria-label={label}>{children}</Link>;
}
