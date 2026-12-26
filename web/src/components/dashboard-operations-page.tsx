"use client";

import { useMemo } from "react";
import { AppShell, ConnectionErrorCard, SignInCard } from "@/components/app-shell";
import { DashboardHome } from "@/components/pages/dashboard";
import { DashboardFirstRun } from "@/components/pages/dashboard-first-run";
import { FilterBar, nameOnlyAccount, useUrlFilters } from "@/components/filters";
import { PageHeader } from "@/components/ui-system";
import { SavedViews } from "@/components/saved-views";
import { UpdateBanner } from "@/components/update-banner";
import { createAccountDirectory } from "@/lib/account-directory";
import { dailyReportExportUrl } from "@/lib/api";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import { useOperationsBootstrap } from "@/components/use-operations-bootstrap";

// The dashboard body, update banner and saved views are not lazy: React.lazy suspends on its first render, so each lazy
// boundary mounted showing its fallback in the shell's commit, and React commits the retry that reveals it no sooner than
// 300 ms after a fallback last appeared or disappeared. That held the dashboard and its data requests 300 ms behind the
// shell, or 600 ms when the banner revealed first.
export function DashboardOperationsPage() {
  const filters = useUrlFilters();
  useAmountsHidden(); // prints the page again when the amounts are hidden or shown
  const { authError, connectionError, loading, metaData, preferences, retry, updatePreferences, user } = useOperationsBootstrap();
  const accountDirectory = useMemo(
    () => createAccountDirectory(metaData?.account_items, metaData?.accounts),
    [metaData],
  );

  if (loading) return <main className="auth-shell"><section className="auth-card panel"><div className="brand-badge">AFF</div><h1>Đang tải trung tâm vận hành…</h1><p className="hint">Đang kiểm tra phiên đăng nhập và kết nối dữ liệu.</p></section></main>;
  if (authError) return <SignInCard message={authError} />;
  if (connectionError || !user) return <ConnectionErrorCard message={connectionError || "Không thể tải cấu hình ứng dụng."} onRetry={retry} />;
  if (!preferences || !metaData) return <ConnectionErrorCard message="Không thể tải cấu hình ứng dụng." onRetry={retry} />;

  return (
    <AppShell
      user={user}
      accountItems={metaData.account_items}
      appVersion={metaData.app_version ?? ""}
      runtimePlatform={metaData.runtime_platform}
      collapsed={preferences.sidebar_collapsed}
      onCollapsedChange={(collapsed) => updatePreferences({ sidebar_collapsed: collapsed })}
      heading={<PageHeader title="Tổng quan hiệu suất" description="Theo dõi hoa hồng, tiến độ mục tiêu và phạm vi dữ liệu hiện tại." />}
    >
      {metaData.runtime_platform !== "android" ? <UpdateBanner capability={metaData.capabilities.update_check} onUpdatePage={false} /> : null}
      {metaData.accounts.length ? <>
        <FilterBar
          accounts={metaData.accounts}
          directory={accountDirectory}
          statuses={metaData.statuses}
          actions={<><SavedViews route="dashboard" /><a className="button-link secondary-link" download="affiliate-daily-report.xlsx" href={dailyReportExportUrl({ accounts: nameOnlyAccount(filters, metaData.accounts).accounts, statuses: filters.statuses, start: filters.start, end: filters.end })}>Xuất báo cáo ngày</a></>}
        />
        <DashboardHome user={user} filters={filters} accounts={metaData.accounts} directory={accountDirectory} preferences={preferences} onPreferencesChange={updatePreferences} kpiDefinitions={metaData.kpi_definitions} />
      </> : <DashboardFirstRun user={user} setup={{ hasAccounts: false, hasImports: false, hasTarget: false }} />}
    </AppShell>
  );
}
