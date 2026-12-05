"use client";

import dynamic from "next/dynamic";
import { Suspense, useMemo } from "react";
import { dailyReportExportUrl } from "@/lib/api";
import { AppShell, ConnectionErrorCard, PendingShell, SignInCard } from "@/components/app-shell";
import { FilterBar, useUrlFilters } from "@/components/filters";
import { Notice, canWrite, isOwner } from "@/components/ui";
import { UpdateBanner } from "@/components/update-banner";
import { DashboardFirstRun } from "@/components/pages/dashboard-first-run";
import { ThemePreferences, type Theme } from "@/components/theme-toggle";
import { SavedViews } from "@/components/saved-views";
import { createAccountDirectory } from "@/lib/account-directory";
import { LoadingState, PageHeader } from "@/components/ui-system";
import { useOperationsBootstrap } from "@/components/use-operations-bootstrap";
import { routeMeta, type RouteKind } from "@/lib/route-meta";

function RouteLoading() {
  return <LoadingState label="Đang tải nội dung trang…" />;
}

const AnalyticsPage = dynamic(() => import("@/components/pages/analytics").then((module) => module.AnalyticsPage), { loading: RouteLoading, ssr: false });
const DashboardHome = dynamic(() => import("@/components/pages/dashboard").then((module) => module.DashboardHome), { loading: RouteLoading, ssr: false });
const OrdersPage = dynamic(() => import("@/components/pages/orders").then((module) => module.OrdersPage), { loading: RouteLoading, ssr: false });
const ImportsPage = dynamic(() => import("@/components/pages/imports").then((module) => module.ImportsPage), { loading: RouteLoading, ssr: false });
const TargetsPage = dynamic(() => import("@/components/pages/targets").then((module) => module.TargetsPage), { loading: RouteLoading, ssr: false });
const AccountsPage = dynamic(() => import("@/components/pages/accounts").then((module) => module.AccountsPage), { loading: RouteLoading, ssr: false });
const DataSettingsPage = dynamic(() => import("@/components/pages/data-settings").then((module) => module.DataSettingsPage), { loading: RouteLoading, ssr: false });
const AndroidUpdateSettings = dynamic(() => import("@/components/pages/update-settings").then((module) => module.AndroidUpdateSettings), { loading: RouteLoading, ssr: false });
const UpdateSettingsPage = dynamic(() => import("@/components/pages/update-settings").then((module) => module.UpdateSettingsPage), { loading: RouteLoading, ssr: false });
const UsersSettingsPage = dynamic(() => import("@/components/pages/users-settings").then((module) => module.UsersSettingsPage), { loading: RouteLoading, ssr: false });
const SyncSettingsPage = dynamic(() => import("@/components/pages/sync-settings").then((module) => module.SyncSettingsPage), { loading: RouteLoading, ssr: false });

// useSearchParams needs this boundary to prerender. Its fallback lives in this client module on purpose: passed
// in from a server page.tsx it is a lazy reference that can suspend while the boundary renders on the client,
// which hid the static shell behind the root loading card.
export function OperationsPage({ route }: { route: RouteKind }) {
  return <Suspense fallback={<PendingShell route={route} />}><RouteContent route={route} /></Suspense>;
}

function RouteContent({ route }: { route: RouteKind }) {
  const filters = useUrlFilters();
  const { authError, connectionError, loading, metaData, preferences, refreshAccountMetadata, retry, updatePreferences, user } = useOperationsBootstrap();
  const accountDirectory = useMemo(
    () => createAccountDirectory(metaData?.account_items, metaData?.accounts),
    [metaData],
  );

  if (loading) return <PendingShell route={route} />;
  if (authError) return <SignInCard message={authError} />;
  if (connectionError || !user) return <ConnectionErrorCard message={connectionError || "Không thể tải cấu hình ứng dụng."} onRetry={retry} />;
  if (!preferences || !metaData) return <ConnectionErrorCard message="Không thể tải cấu hình ứng dụng." onRetry={retry} />;
  const pageMeta = routeMeta[route];
  const shellProps = {
    user,
    appVersion: metaData.app_version ?? "",
    runtimePlatform: metaData.runtime_platform,
    collapsed: preferences.sidebar_collapsed,
    onCollapsedChange: (collapsed: boolean) => updatePreferences({ sidebar_collapsed: collapsed }),
    heading: <PageHeader title={pageMeta.title} description={pageMeta.copy} />,
  };
  if (pageMeta.needsWrite && !canWrite(user)) return <AppShell {...shellProps}><Notice text="Bạn không có quyền nhập dữ liệu. Hãy liên hệ chủ sở hữu để được cấp quyền." /></AppShell>;
  if (pageMeta.needsOwner && !isOwner(user)) return <AppShell {...shellProps}><Notice text="Chỉ chủ sở hữu được truy cập trang này." /></AppShell>;

  return (
    <AppShell {...shellProps}>
      {metaData.runtime_platform !== "android" ? <UpdateBanner capability={metaData.capabilities.update_check} onUpdatePage={route === "update"} /> : null}
      {(["dashboard", "analytics", "orders"] as RouteKind[]).includes(route) ? <SavedViews route={route as "dashboard" | "analytics" | "orders"} /> : null}
      {pageMeta.filters ? <FilterBar accounts={metaData.accounts} directory={accountDirectory} statuses={route === "targets" ? [] : metaData.statuses} showSearch={pageMeta.search} actions={route === "dashboard" ? <a className="button-link secondary-link" download="affiliate-daily-report.xlsx" href={dailyReportExportUrl({ accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end })}>Xuất báo cáo ngày</a> : null} /> : null}
      {route === "dashboard" ? metaData.accounts.length
        ? <DashboardHome user={user} filters={filters} accounts={metaData.accounts} directory={accountDirectory} preferences={preferences} onPreferencesChange={updatePreferences} kpiDefinitions={metaData.kpi_definitions} />
        : <DashboardFirstRun user={user} setup={{ hasAccounts: false, hasImports: false, hasTarget: false }} />
        : null}
      {route === "analytics" ? <AnalyticsPage filters={filters} directory={accountDirectory} kpiDefinitions={metaData.kpi_definitions} /> : null}
      {route === "orders" ? <OrdersPage filters={filters} directory={accountDirectory} /> : null}
      {route === "imports" ? <ImportsPage user={user} accounts={metaData.accounts} directory={accountDirectory} maxUploadMb={metaData.max_upload_mb} /> : null}
      {route === "targets" ? <TargetsPage user={user} filters={filters} accounts={metaData.accounts} directory={accountDirectory} /> : null}
      {route === "accounts" ? <AccountsPage onAccountsChanged={refreshAccountMetadata} /> : null}
      {route === "preferences" ? <ThemePreferences value={preferences.theme} onChange={(theme: Theme) => updatePreferences({ theme })} /> : null}
      {route === "data" ? <DataSettingsPage capability={metaData.capabilities.data_admin} backend={metaData.capabilities.database_backend} /> : null}
      {route === "sync" ? <SyncSettingsPage capability={metaData.capabilities.sync} backend={metaData.capabilities.database_backend} runtimePlatform={metaData.runtime_platform} /> : null}
      {route === "update" ? metaData.runtime_platform === "android"
        ? <AndroidUpdateSettings capability={metaData.capabilities.android_update} status={metaData.android_update} />
        : <UpdateSettingsPage checkCapability={metaData.capabilities.update_check} installCapability={metaData.capabilities.update_install} /> : null}
      {route === "users" ? <UsersSettingsPage currentUser={user} accounts={metaData.accounts} directory={accountDirectory} identityPolicy={metaData.identity_policy} /> : null}
    </AppShell>
  );
}
