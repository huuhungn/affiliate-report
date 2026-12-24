import type { ReactNode } from "react";
import { cn } from "@/lib/cn";
import styles from "./styles.module.css";

export function PageHeader({ title, description, meta, actions, className }: { title: string; description?: string; meta?: ReactNode; actions?: ReactNode; className?: string }) {
  return (
    <div data-slot="page-header" className={cn(styles.pageHeader, "page-heading", className)}>
      <div className={styles.pageTitle}>
        <h1>{title}</h1>
        {description ? <p className="subtle">{description}</p> : null}
      </div>
      {meta ? <div className={styles.pageMeta}>{meta}</div> : null}
      {actions ? <div className={styles.pageActions}>{actions}</div> : null}
    </div>
  );
}
