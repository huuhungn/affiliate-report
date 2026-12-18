import type { Metadata } from "next";
import type { ReactNode } from "react";

// The page is a client component and cannot export metadata itself.
export const metadata: Metadata = { title: "Dữ liệu đám mây" };

export default function Layout({ children }: { children: ReactNode }) {
  return children;
}
