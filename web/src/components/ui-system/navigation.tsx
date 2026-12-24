import type { ComponentProps } from "react";
import { cn } from "@/lib/cn";
import styles from "./styles.module.css";

export function SegmentedControl({ className, ...props }: ComponentProps<"div">) {
  return <div data-slot="segmented-control" className={cn(styles.segmented, className)} role="group" {...props} />;
}
