"use client";

import { lazy, Suspense, useMemo } from "react";
import { AppShell, ConnectionErrorCard, PendingShell, SignInCard } from "@/components/app-shell";
import { DashboardFirstRun } from "@/components/pages/dashboard-first-run";
import { FilterBar, useUrlFilters } from "@/components/filters";
import { LoadingState, PageHeader } from "@/components/ui-system";
import { createAccountDirectory } from "@/lib/account-directory";
import { dailyReportExportUrl } from "@/lib/api";
import { routeMeta } from "@/lib/route-meta";
import { useOperationsBootstrap } from "@/components/use-operations-bootstrap";

function RouteLoading() {
  return <LoadingState label="Đang tải nội dung trang…" />;
}

const DashboardHome = lazy(() => import("@/components/pages/dashboard").then((module) => ({ default: module.DashboardHome })));
const SavedViews = lazy(() => import("@/components/saved-views").then((module) => ({ default: module.SavedViews })));
const UpdateBanner = lazy(() => import("@/components/update-banner").then((module) => ({ default: module.UpdateBanner })));

// The useSearchParams boundary and its fallback stay in this client module, as in OperationsPage.
export function DashboardOperationsPage() {
  return <Suspense fallback={<PendingShell route="dashboard" />}><DashboardContent /></Suspense>;
}

function DashboardContent() {
  const filters = useUrlFilters();
  const { authError, connectionError, loading, metaData, preferences, retry, updatePreferences, user } = useOperationsBootstrap();
  const accountDirectory = useMemo(
    () => createAccountDirectory(metaData?.account_items, metaData?.accounts),
    [metaData],
  );

  if (loading) return <PendingShell route="dashboard" />;
  if (authError) return <SignInCard message={authError} />;
  if (connectionError || !user) return <ConnectionErrorCard message={connectionError || "Không thể tải cấu hình ứng dụng."} onRetry={retry} />;
  if (!preferences || !metaData) return <ConnectionErrorCard message="Không thể tải cấu hình ứng dụng." onRetry={retry} />;

  return (
    <AppShell
      user={user}
      appVersion={metaData.app_version ?? ""}
      runtimePlatform={metaData.runtime_platform}
      collapsed={preferences.sidebar_collapsed}
      onCollapsedChange={(collapsed) => updatePreferences({ sidebar_collapsed: collapsed })}
      heading={<PageHeader title={routeMeta.dashboard.title} description={routeMeta.dashboard.copy} />}
    >
      {metaData.runtime_platform !== "android" ? <Suspense fallback={null}><UpdateBanner capability={metaData.capabilities.update_check} onUpdatePage={false} /></Suspense> : null}
      {metaData.accounts.length ? <>
        <Suspense fallback={null}><SavedViews route="dashboard" /></Suspense>
        <FilterBar
          accounts={metaData.accounts}
          directory={accountDirectory}
          statuses={metaData.statuses}
          actions={<a className="button-link secondary-link" download="affiliate-daily-report.xlsx" href={dailyReportExportUrl({ accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end })}>Xuất báo cáo ngày</a>}
        />
        <Suspense fallback={<RouteLoading />}><DashboardHome user={user} filters={filters} accounts={metaData.accounts} directory={accountDirectory} preferences={preferences} onPreferencesChange={updatePreferences} kpiDefinitions={metaData.kpi_definitions} /></Suspense>
      </> : <DashboardFirstRun user={user} setup={{ hasAccounts: false, hasImports: false, hasTarget: false }} />}
    </AppShell>
  );
}
