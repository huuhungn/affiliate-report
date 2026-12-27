"use client";

import { Dialog, Popover, Tooltip } from "radix-ui";
import { Info, X } from "lucide-react";
import { useId, useRef, type ReactNode, type RefObject } from "react";
import { cn } from "@/lib/cn";
import styles from "./styles.module.css";

/** These dialogs have no Radix trigger, so Radix leaves focus on the page body: give it back to what had it. */
function useReturnFocus(restoreFocusRef?: RefObject<HTMLElement | null>) {
  const opener = useRef<Element | null>(null);
  return {
    onOpenAutoFocus: () => { opener.current = document.activeElement; },
    onCloseAutoFocus: (event: Event) => {
      const target = restoreFocusRef?.current ?? opener.current;
      // A row that left the page with its button has nothing to return to.
      if (!(target instanceof HTMLElement) || !target.isConnected || target === document.body) return;
      event.preventDefault();
      // The opener is where the reader left it: coming back to it must not move the page.
      target.focus({ preventScroll: target === opener.current });
    },
  };
}

export function AppDialog({ open, onOpenChange, title, description, children, footer, bodyLabel, restoreFocusRef, className }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode; footer?: ReactNode; /** Names a body that has nothing to focus, so the keyboard can reach and scroll it. */ bodyLabel?: string; restoreFocusRef?: RefObject<HTMLElement | null>; className?: string }) {
  const returnFocus = useReturnFocus(restoreFocusRef);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          className={cn(styles.dialog, className)}
          data-motion="pop"
          {...returnFocus}
        >
          <div className={styles.dialogHeader}>
            <div><Dialog.Title>{title}</Dialog.Title>{description ? <Dialog.Description>{description}</Dialog.Description> : null}</div>
            <Dialog.Close className={styles.closeButton} aria-label="Đóng"><X size={18} aria-hidden="true" /></Dialog.Close>
          </div>
          <div className={styles.dialogBody} {...(bodyLabel ? { role: "region", "aria-label": bodyLabel, tabIndex: 0 } : {})}>{children}</div>
          {footer ? <div className={styles.dialogFooter}>{footer}</div> : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function Sheet({ open, onOpenChange, title, description, children, restoreFocusRef, className }: { open: boolean; onOpenChange: (open: boolean) => void; title: string; description?: string; children: ReactNode; restoreFocusRef?: RefObject<HTMLElement | null>; className?: string }) {
  const returnFocus = useReturnFocus(restoreFocusRef);
  return (
    <Dialog.Root open={open} onOpenChange={onOpenChange}>
      <Dialog.Portal>
        <Dialog.Overlay className={styles.overlay} />
        <Dialog.Content
          className={cn(styles.sheet, className)}
          {...returnFocus}
        >
          <div className={styles.sheetGrabber} aria-hidden="true" />
          <div className={styles.dialogHeader}>
            <div><Dialog.Title>{title}</Dialog.Title>{description ? <Dialog.Description>{description}</Dialog.Description> : null}</div>
            <Dialog.Close className={styles.closeButton} aria-label="Đóng"><X size={18} aria-hidden="true" /></Dialog.Close>
          </div>
          <div className={styles.dialogBody}>{children}</div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function AppTooltip({ label, children }: { label: string; children: ReactNode }) {
  return (
    <Tooltip.Provider delayDuration={500}>
      <Tooltip.Root>
        <Tooltip.Trigger asChild>{children}</Tooltip.Trigger>
        <Tooltip.Portal><Tooltip.Content className={styles.tooltip} sideOffset={7}>{label}<Tooltip.Arrow className={styles.tooltipArrow} /></Tooltip.Content></Tooltip.Portal>
      </Tooltip.Root>
    </Tooltip.Provider>
  );
}

/** "How calculated" help next to a label. A popover, not a tooltip: a tooltip never opens on tap. */
export function InfoPopover({ label, children }: { label: string; children: ReactNode }) {
  const titleId = useId();
  const bodyId = useId();
  return (
    <Popover.Root>
      <Popover.Trigger className={styles.infoTrigger} aria-label={`Cách tính ${label}`}><Info size={15} strokeWidth={2} aria-hidden="true" /></Popover.Trigger>
      <Popover.Portal>
        <Popover.Content className={styles.infoPopover} data-motion="pop" aria-labelledby={titleId} aria-describedby={bodyId} side="bottom" align="start" sideOffset={4} collisionPadding={12}>
          <p id={titleId} className={styles.infoTitle}>{label}</p>
          <div id={bodyId}>{children}</div>
        </Popover.Content>
      </Popover.Portal>
    </Popover.Root>
  );
}
