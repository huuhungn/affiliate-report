import type { Metadata } from "next";
import { Suspense } from "react";
import { DashboardOperationsPage } from "@/components/dashboard-operations-page";

export const metadata: Metadata = { title: "Tổng quan" };

export default function Page() {
  return (
    <Suspense fallback={<main className="auth-shell"><section className="auth-card panel"><h1>Đang tải…</h1></section></main>}>
      <DashboardOperationsPage />
    </Suspense>
  );
}
