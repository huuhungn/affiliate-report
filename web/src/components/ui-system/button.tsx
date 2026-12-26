"use client";

import { Slot } from "radix-ui";
import { LoaderCircle } from "lucide-react";
import type { ButtonHTMLAttributes, ComponentProps, ReactNode } from "react";
import { cn } from "@/lib/cn";
import styles from "./styles.module.css";

export type ButtonTone = "primary" | "secondary" | "quiet" | "danger";
export type ButtonSize = "sm" | "md" | "lg";

export function Button({
  asChild = false,
  tone = "secondary",
  size = "md",
  loading = false,
  leading,
  trailing,
  className,
  children,
  disabled,
  onClick,
  ...props
}: ComponentProps<"button"> & {
  asChild?: boolean;
  tone?: ButtonTone;
  size?: ButtonSize;
  loading?: boolean;
  leading?: ReactNode;
  trailing?: ReactNode;
}) {
  const Component = asChild ? Slot.Root : "button";
  return (
    <Component
      data-slot="button"
      data-tone={tone}
      data-size={size}
      aria-busy={loading || undefined}
      // A disabled button drops the keyboard focus to the page, so a busy one only refuses clicks.
      aria-disabled={loading || undefined}
      className={cn(styles.button, className)}
      disabled={asChild ? undefined : disabled}
      // shortcut: an asChild child's own onClick still runs while loading; stop it here once an asChild button loads.
      onClick={loading ? (event) => event.preventDefault() : onClick}
      {...props}
    >
      {loading ? <LoaderCircle className={styles.spinner} size={17} aria-hidden="true" /> : leading}
      <span>{children}</span>
      {trailing}
    </Component>
  );
}

/** A quiet square button that shows only an icon; `label` is its name and its tooltip. */
export function IconButton({ label, className, children, ...props }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & { label: string; children: ReactNode }) {
  return <button type="button" data-slot="icon-button" data-tone="quiet" data-size="md" className={cn(styles.button, styles.iconButton, className)} aria-label={label} title={label} {...props}>{children}</button>;
}
