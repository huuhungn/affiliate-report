"use client";

import Link from "next/link";
import { Dialog } from "radix-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ReactNode, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { BarChart3, CalendarDays, ChevronDown, CircleDollarSign, Clapperboard, Command, Copy, Download, Eye, EyeOff, FileSpreadsheet, Flag, Home, LogIn, LogOut, MoreHorizontal, PackageSearch, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings, Shield, Target, UploadCloud, WifiOff, X, XCircle, type LucideIcon } from "lucide-react";
import { setAmountsHidden } from "@/lib/hide-amounts";
import { useAmountsHidden } from "@/lib/use-amounts-hidden";
import { androidHomeWidget, androidLiveTimer, androidNotifications } from "@/lib/android-native";
import { clearWhenHidden, onAppOpenRequest, updateHomeWidget } from "@/lib/home-widget";
import { setOpenSampleKeys } from "@/lib/sample-live";
import { onApiRefresh } from "@/lib/use-api";
import { ApiError, CurrentUser, exitApplication, addLiveReminders, loadLiveReminders, loadWidgetCommission, loginUrl, logout, ordersExportUrl, sampleKeys, type MetaResponse } from "@/lib/api";
import { stillPostable, urgencyCounts } from "@/lib/samples";
import { searchMatcher } from "@/lib/text-search";
import { useSampleList } from "@/lib/sample-store";
import { onReminderTap, pullLiveReminders, syncLiveReminders, syncReminders } from "@/lib/reminders";
import { refreshRecap } from "@/lib/recap-sync";
import { useNow } from "@/lib/use-now";
import { ConfirmDialog, canWrite } from "@/components/ui";
import { BottomSheet } from "@/components/primitives";
import { CloudExports } from "@/components/cloud-exports";
import { CloudNotices } from "@/components/cloud-notices";
import { LegacyDataNotice } from "@/components/legacy-data-notice";
import { addNotice, removeNotice } from "@/lib/cloud/notices";
import { useUrlFilters } from "@/components/filters";
import { currentMonth, errorMessage, formatDay, previousMonth, roleLabel, vietnamToday, wholeMonth } from "@/lib/format";
import { orderIdQuery, orderSearchHref, periodHref } from "@/lib/filter-query";
import { routeIsActive } from "@/lib/navigation";
import { cn } from "@/lib/cn";
import styles from "./app-shell.module.css";

/** The tabs of the phone's bottom bar, in order; every other page is behind "Thêm". */
const MOBILE_TABS = ["/", "/orders", "/imports", "/samples"];

type NavItem = { href: string; label: string; desc: string; icon: LucideIcon; roles?: Array<CurrentUser["role"]>; shortLabel?: string };

const navGroups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Báo cáo",
    items: [
      { href: "/", label: "Tổng quan", desc: "Hoa hồng, mục tiêu, cảnh báo", icon: Home },
      { href: "/analytics", label: "Phân tích", desc: "Tài chính và xu hướng", icon: BarChart3 },
      { href: "/race", label: "Đường đua", desc: "Đua với chính mình", icon: Flag },
      { href: "/orders", label: "Đơn hàng", desc: "Tra cứu và xuất Excel", icon: PackageSearch },
    ],
  },
  {
    title: "Vận hành",
    items: [
      { href: "/imports", label: "Nhập dữ liệu", desc: "Nhập tệp TikTok .xlsx", icon: UploadCloud, roles: ["operator", "owner"], shortLabel: "Nhập" },
      { href: "/samples", label: "Hàng mẫu", desc: "Hạn trả mẫu, đếm ngược", icon: Clapperboard },
      { href: "/targets", label: "Mục tiêu", desc: "Chỉ tiêu ngày và mục tiêu tháng", icon: Target },
      { href: "/accounts", label: "Tài khoản", desc: "Thêm, sửa và lưu trữ", icon: CircleDollarSign, roles: ["owner"] },
    ],
  },
  {
    title: "Hệ thống",
    items: [
      { href: "/settings/preferences", label: "Giao diện", desc: "Sáng, tối hoặc theo hệ thống", icon: Settings },
      { href: "/settings/update", label: "Cập nhật", desc: "Kiểm tra và cài bản mới", icon: FileSpreadsheet, roles: ["owner"] },
    ],
  },
];

function allowedItems(user: CurrentUser) {
  return navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => !item.roles || item.roles.includes(user.role)),
    }))
    .filter((group) => group.items.length);
}

// Pages whose URL carries the report filters, so "current filters" and a period switch mean something there.
const REPORT_ROUTES = ["/", "/analytics", "/orders"];

type CommandEntry = { key: string; label: string; desc: string; icon: LucideIcon; href?: string; download?: string; current?: boolean; afterClose?: () => void };

// The summary needs the dashboard's loaded numbers, so the palette asks the dashboard's own "Chia sẻ" button
// to copy it (same text, clipboard fallback and status message) instead of building a second copy.
// Only a visible button: in a dashboard block hidden by the user, its status line would be hidden too.
const copySummaryButton = () => {
  const button = document.querySelector<HTMLButtonElement>('[data-command="copy-summary"]');
  return button?.getClientRects().length ? button : null;
};

function CommandItem({ entry, isDefault, onSelect }: { entry: CommandEntry; isDefault: boolean; onSelect: () => void }) {
  const Icon = entry.icon;
  const props = { "data-command-item": "", "data-default": isDefault || undefined, onClick: onSelect };
  const content = <><Icon size={18} aria-hidden="true" /><span><strong>{entry.label}</strong><small>{entry.desc}</small></span></>;
  if (!entry.href) return <button type="button" {...props}>{content}</button>;
  if (entry.download) return <a href={entry.href} download={entry.download} {...props}>{content}</a>;
  return <Link href={entry.href} aria-current={entry.current ? "page" : undefined} {...props}>{content}</Link>;
}

function NavBadge({ count }: { count: number }) {
  return count ? <span className="nav-badge" aria-hidden="true">{count > 99 ? "99+" : count}</span> : null;
}

function NavLink({ item, active, onClick, compact = false, iconOnly = false, badge = 0 }: { item: NavItem; active: boolean; onClick?: () => void; compact?: boolean; iconOnly?: boolean; badge?: number }) {
  const Icon = item.icon;
  const name = badge ? `${item.label}, ${badge} cần trả gấp` : item.label;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} aria-label={iconOnly ? name : undefined} title={iconOnly ? name : undefined} onClick={onClick} className={compact ? "mobile-nav-link" : undefined} data-active={active || undefined}>
      <Icon className="nav-icon" size={compact ? 20 : 18} aria-hidden="true" />
      <span><strong>{compact ? item.shortLabel ?? item.label : item.label}</strong>{compact ? null : <small>{item.desc}</small>}</span>
      <NavBadge count={badge} />
      {badge && !iconOnly ? <span className="sr-only">, {badge} cần trả gấp</span> : null}
    </Link>
  );
}

/** Open samples overdue or due within 3 days, for the badge on "Hàng mẫu"; 0 while loading or when the list fails. */
function useUrgentSampleCount() {
  const now = useNow(60_000);
  const counts = urgencyCounts((useSampleList() ?? []).filter((task) => stillPostable(task, now)), now);
  return counts.overdue + counts.urgent;
}

/** Android: keeps the phone's reminders in step with the samples and accounts and opens what a tap outside the app asks for. */
function useSampleReminders(accounts: MetaResponse["account_items"] | undefined) {
  const samples = useSampleList();
  const now = useNow(60_000);
  const router = useRouter();
  const dataRound = useDataRound(androidNotifications);
  useEffect(() => {
    if (samples) void syncReminders(samples, now).catch(() => console.warn("Sample reminders were not scheduled."));
  }, [samples, now]);
  useEffect(() => {
    // Without the list, the LIVE reminders Android holds are left as they are.
    if (!accounts || !androidNotifications()) return;
    let current = true;
    void (async () => {
      await pullLiveReminders({ load: loadLiveReminders, add: addLiveReminders }).catch(() => console.warn("LIVE reminders were not read from the cloud.")); // the phone's own copy is still there
      if (current) await syncLiveReminders(accounts, now);
    })().catch(() => console.warn("LIVE reminders were not scheduled."));
    return () => { current = false; };
  }, [accounts, now, dataRound]);
  useEffect(() => {
    const offReminder = onReminderTap((path) => router.push(path));
    const offRequest = onAppOpenRequest((path) => router.push(path));
    return () => {
      offReminder();
      offRequest();
    };
  }, [router]);
  useHomeWidget(samples, vietnamToday(now.getTime()));
  useWeeklyRecap(samples, now);
  // Android: a LIVE kept from an earlier run of the app gets its countdown back, for the samples still to return.
  useEffect(() => {
    if (!samples || !androidLiveTimer()) return;
    let current = true;
    void sampleKeys().then((keyOf) => {
      if (current) setOpenSampleKeys(new Set(samples.filter((task) => task.status !== "posted").flatMap((task) => keyOf(task.id) ?? [])));
    }, () => undefined);
    return () => { current = false; };
  }, [samples]);
}

/** Counts the data changes while `active`. */
function useDataRound(active: () => unknown) {
  const [round, setRound] = useState(0);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `active` asks for a phone feature, which never changes
  useEffect(() => (active() ? onApiRefresh(() => setRound((value) => value + 1)) : undefined), []);
  return round;
}

/** Android: rewrites Sunday's recap when the data, the samples, the hidden amounts or the hour change. */
function useWeeklyRecap(samples: ReturnType<typeof useSampleList>, now: Date) {
  const amountsHidden = useAmountsHidden();
  const dataRound = useDataRound(androidNotifications);
  // Sunday 20:00 and the hour after it both begin on a whole hour.
  const hour = Math.floor(now.getTime() / 3_600_000);
  useEffect(() => {
    // Without the sample list too: hiding the amounts has to reach a notification already planned.
    void refreshRecap(samples, new Date()).catch(() => console.warn("The weekly recap was not scheduled."));
  }, [samples, hour, amountsHidden, dataRound]);
}

/** Android: keeps the home screen widget in step with the figures, the samples, the hidden amounts and the date. */
function useHomeWidget(samples: ReturnType<typeof useSampleList>, today: string) {
  const amountsHidden = useAmountsHidden();
  const dataRound = useDataRound(androidHomeWidget);
  useEffect(clearWhenHidden, []);
  useEffect(() => {
    if (!samples || !androidHomeWidget()) return;
    let current = true;
    void (async () => {
      const commission = await loadWidgetCommission(today);
      if (current) updateHomeWidget({ ...commission, samples });
    })().catch(() => console.warn("The home screen widget was not updated."));
    return () => {
      current = false;
    };
  }, [samples, today, amountsHidden, dataRound]);
}

export function AppShell({ user, accountItems, appVersion, runtimePlatform, heading, children, collapsed = false, onCollapsedChange }: { user: CurrentUser; accountItems?: MetaResponse["account_items"]; appVersion?: string; runtimePlatform?: MetaResponse["runtime_platform"]; heading?: ReactNode; children: ReactNode; collapsed?: boolean; onCollapsedChange?: (collapsed: boolean) => Promise<void> }) {
  const pathname = usePathname();
  const groups = useMemo(() => allowedItems(user), [user]);
  useSampleReminders(accountItems);
  const allItems = groups.flatMap((group) => group.items);
  const primaryMobile = MOBILE_TABS.flatMap((href) => allItems.filter((item) => item.href === href));
  const moreItems = allItems.filter((item) => !primaryMobile.some((primary) => primary.href === item.href));
  const moreActive = moreItems.some((item) => routeIsActive(pathname, item.href));
  const settingsItems = groups.find((group) => group.title === "Hệ thống")?.items ?? [];
  const settingsActive = pathname.startsWith("/settings/");
  const currentSetting = settingsItems.find((item) => routeIsActive(pathname, item.href));
  const [moreOpen, setMoreOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [exiting, setExiting] = useState(false);
  const [exitError, setExitError] = useState("");
  const [askExit, setAskExit] = useState(false);
  const [commandOpen, setCommandOpen] = useState(false);
  const amountsAreHidden = useAmountsHidden();
  const [commandQuery, setCommandQuery] = useState("");
  const [savingSidebar, setSavingSidebar] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const searchParams = useSearchParams();
  const filters = useUrlFilters();
  const commandGroupId = useId();
  const commandInputRef = useRef<HTMLInputElement>(null);
  const commandTriggerRef = useRef<HTMLButtonElement>(null);
  const afterCommandClose = useRef<(() => void) | null>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const [summaryReady, setSummaryReady] = useState(false);
  const urgentSamples = useUrgentSampleCount();
  const badgeFor = (item: NavItem) => (item.href === "/samples" ? urgentSamples : 0);
  const reportPage = REPORT_ROUTES.some((href) => routeIsActive(pathname, href));
  const orderId = orderIdQuery(commandQuery);
  const actions: CommandEntry[] = [];
  if (canWrite(user)) actions.push({ key: "import", label: "Nhập tệp TikTok", desc: "Mở trang nhập, sẵn sàng chọn tệp .xlsx", icon: UploadCloud, href: "/imports?pick=file" });
  if (reportPage) {
    actions.push({
      key: "export",
      label: "Xuất Excel đơn hàng",
      desc: `Theo bộ lọc đang xem, ${formatDay(filters.start)} – ${formatDay(filters.end)}`,
      icon: Download,
      href: ordersExportUrl({ accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end, search: filters.search, productIds: filters.productIds, shopIds: filters.shopIds }),
      download: "affiliate-orders.xlsx",
    });
    for (const [label, month] of [["Xem tháng này", currentMonth()], ["Xem tháng trước", previousMonth()]]) {
      const range = wholeMonth(month);
      actions.push({ key: month, label, desc: `Đổi kỳ sang ${formatDay(range.start)} – ${formatDay(range.end)}`, icon: CalendarDays, href: periodHref(pathname, searchParams.toString(), range) });
    }
  }
  if (canWrite(user)) actions.push({ key: "sample", label: "Thêm hàng mẫu", desc: "Mở Hàng mẫu, sẵn sàng nhập sản phẩm và hạn chót", icon: Clapperboard, href: "/samples?new=1" });
  actions.push({ key: "amounts", label: amountsAreHidden ? "Hiện số tiền" : "Ẩn số tiền", desc: "Che mọi số tiền trên màn hình khi quay video hoặc chia sẻ màn hình", icon: amountsAreHidden ? Eye : EyeOff, afterClose: () => setAmountsHidden(!amountsAreHidden) });
  if (summaryReady) actions.push({ key: "copy-summary", label: "Sao chép tóm tắt", desc: "Chép số liệu Tổng quan đang xem để dán vào Zalo", icon: Copy, afterClose: () => copySummaryButton()?.dispatchEvent(new Event("copy-summary")) });
  const pages: CommandEntry[] = allItems.map((item) => ({ key: item.href, label: item.label, desc: item.desc, icon: item.icon, href: item.href, current: routeIsActive(pathname, item.href) }));
  const found = searchMatcher(commandQuery);
  const matches = (entry: CommandEntry) => found(`${entry.label} ${entry.desc}`);
  const commandGroups = [
    { title: "Hành động", entries: [...(orderId ? [{ key: "order", label: `Tìm đơn ${orderId}`, desc: "Mở Đơn hàng và tìm theo mã này", icon: PackageSearch, href: orderSearchHref(orderId, searchParams.toString()) }] : []), ...actions.filter(matches)] },
    { title: "Trang", entries: pages.filter(matches) },
  ].filter((group) => group.entries.length);
  // Enter runs the first result: the name of a page opens that page, never an action that happens to mention it.
  if (commandQuery.trim() && pages.some((entry) => found(entry.label))) commandGroups.reverse();

  function selectCommand(entry: CommandEntry) {
    afterCommandClose.current = entry.afterClose ?? null;
    setCommandQuery("");
    setCommandOpen(false);
  }

  // Arrow keys walk the search box and the results as one loop; Enter in the search box runs the first result
  // once something is typed, so a reflex Enter on the empty box neither navigates nor downloads.
  function onCommandKeyDown(event: ReactKeyboardEvent<HTMLDivElement>) {
    const items = [...event.currentTarget.querySelectorAll<HTMLElement>("[data-command-item]")];
    // Enter that commits an input method composition (Vietnamese keyboards) only finishes the word; WebKit reports it as keyCode 229.
    const composing = event.nativeEvent.isComposing || event.keyCode === 229;
    if (event.key === "Enter" && !composing && commandQuery.trim() && event.target === commandInputRef.current) {
      event.preventDefault();
      items[0]?.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    event.preventDefault();
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = event.key === "ArrowDown" ? index + 1 : (index === -1 ? items.length : index) - 1;
    (items[next] ?? commandInputRef.current)?.focus();
  }

  useEffect(() => {
    function onKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCommandOpen((open) => !open);
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  async function toggleSidebar() {
    if (!onCollapsedChange || savingSidebar) return;
    setSavingSidebar(true);
    try {
      await onCollapsedChange(!collapsed);
    } finally {
      setSavingSidebar(false);
    }
  }

  async function handleLogout(force = false) {
    try {
      await logout(force);
    } catch (reason) {
      // Cloud mode refuses (409) while edits are unsent: stay here and let the user choose, instead of losing them.
      if (reason instanceof ApiError && reason.status === 409) {
        addNotice({
          id: "signout",
          tone: "warning",
          text: reason.message,
          action: {
            label: "Đăng xuất và bỏ thay đổi",
            run: async () => {
              removeNotice("signout");
              await handleLogout(true);
            },
          },
        });
        return;
      }
    }
    window.location.href = loginUrl();
  }

  async function handleExit() {
    if (!user.desktop_control_token) return;
    setAskExit(false);
    setExiting(true);
    setExitError("");
    try {
      await exitApplication(user.desktop_control_token);
    } catch (reason) {
      setExiting(false);
      setExitError(errorMessage(reason, "Không thể thoát ứng dụng."));
    }
  }

  return (
    <div className={cn("cockpit-shell", styles.shell, collapsed && "sidebar-collapsed")}>
      <a className={styles.skipLink} href="#main-content">Bỏ qua tới nội dung</a>
      <aside className="sidebar" aria-label="Điều hướng chính">
        <div className="sidebar-brand">
          <span className="brand-mark" aria-hidden="true" />
          <div>
            <strong>Affiliate Report</strong>
            <span>{appVersion ? `Phiên bản ${appVersion}` : "Báo cáo vận hành"}</span>
          </div>
          <button className={cn("sidebar-collapse", styles.sidebarCollapse)} type="button" onClick={() => void toggleSidebar()} disabled={savingSidebar} aria-label={collapsed ? "Mở rộng thanh điều hướng" : "Thu gọn thanh điều hướng"} title={collapsed ? "Mở rộng" : "Thu gọn"}>
            {collapsed ? <PanelLeftOpen size={17} aria-hidden="true" /> : <PanelLeftClose size={17} aria-hidden="true" />}
          </button>
        </div>
        <nav>
          {groups.map((group) => (
            <div className="nav-group" key={group.title}>
              <p className="nav-group-title">{group.title}</p>
              {group.items.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} iconOnly={collapsed} badge={badgeFor(item)} />)}
            </div>
          ))}
        </nav>
        <div className="sidebar-footer">
          {exitError ? <span className="exit-error" role="alert">{exitError}</span> : null}
          <div className="sidebar-actions">
            <button type="button" onClick={() => void handleLogout()} aria-label="Đăng xuất" title={collapsed ? "Đăng xuất" : undefined}><LogOut size={16} aria-hidden="true" /><span>Đăng xuất</span></button>
            {runtimePlatform !== "android" && user.desktop_app && user.desktop_control_token ? <button className="exit-button" type="button" onClick={() => setAskExit(true)} disabled={exiting} aria-label="Thoát ứng dụng" title={collapsed ? "Thoát ứng dụng" : undefined}><XCircle size={16} aria-hidden="true" /><span>{exiting ? "Đang thoát…" : "Thoát"}</span></button> : null}
          </div>
        </div>
      </aside>

      <main id="main-content" tabIndex={-1} className={cn("cockpit-main", styles.main)}>
        {/* The fade runs on mount: each route change remounts the shell behind its loading state. Moving the shell into a layout would stop it. */}
        <div className={cn("workspace-frame", styles.pageEnter)}>
          <header className="cockpit-header">
            {heading}
            <div className="header-actions">
              <button ref={commandTriggerRef} className={cn("command-trigger", styles.commandTrigger)} type="button" onClick={() => setCommandOpen(true)} aria-keyshortcuts="Control+K Meta+K">
                <Search size={16} aria-hidden="true" /><span>Tìm nhanh</span><kbd aria-hidden="true">Ctrl K</kbd>
              </button>
              <button className={cn("command-trigger", styles.amountsToggle)} type="button" aria-pressed={amountsAreHidden} aria-label="Ẩn số tiền" title={amountsAreHidden ? "Đang ẩn số tiền. Bấm để hiện lại." : "Ẩn số tiền khi quay hoặc chia sẻ màn hình"} onClick={(event) => {
                setAmountsHidden(!amountsAreHidden);
                // On a phone the pressed button leaves once the amounts are back; keep the focus beside it.
                const button = event.currentTarget;
                requestAnimationFrame(() => { if (!button.getClientRects().length) commandTriggerRef.current?.focus(); });
              }}>
                {amountsAreHidden ? <EyeOff size={16} aria-hidden="true" /> : <Eye size={16} aria-hidden="true" />}
              </button>
              <div className="user-menu" role="group" aria-label="Tài khoản hiện tại">
                <Shield size={16} aria-hidden="true" />
                <span className="user-email" title={user.email}>{user.email}</span>
                <strong>{roleLabel(user.role)}</strong>
              </div>
            </div>
          </header>
          {settingsActive && settingsItems.length ? (
            <>
              <nav className={styles.settingsNav} aria-label="Các mục cài đặt">
                <span className={styles.settingsLabel}>Cài đặt</span>
                <div>
                  {settingsItems.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} />)}
                </div>
              </nav>
              <button ref={settingsButtonRef} className={styles.settingsSwitcher} type="button" aria-haspopup="dialog" aria-expanded={settingsOpen} onClick={() => setSettingsOpen(true)}>
                <span><Settings size={18} aria-hidden="true" /><span><small>Cài đặt</small><strong>{currentSetting?.label ?? "Chọn mục"}</strong></span></span>
                <ChevronDown size={18} aria-hidden="true" />
              </button>
            </>
          ) : null}
          <div className="workspace-content"><CloudExports /><LegacyDataNotice /><CloudNotices />{children}</div>
        </div>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Điều hướng nhanh mobile">
        {primaryMobile.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} compact badge={badgeFor(item)} />)}
        <button ref={moreButtonRef} className="mobile-nav-link" type="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-current={moreActive ? "page" : undefined} onClick={() => setMoreOpen(true)}>
          <MoreHorizontal size={20} aria-hidden="true" />
          <span><strong>Thêm</strong></span>
        </button>
      </nav>

      <BottomSheet open={moreOpen} onOpenChange={setMoreOpen} restoreFocusRef={moreButtonRef} title="Thêm mục" description="Các khu vực ít dùng hơn trong trung tâm vận hành.">
        <div className="more-sheet-list">
          {moreItems.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} onClick={() => setMoreOpen(false)} />)}
          <p className={styles.signedInAs}>Đang đăng nhập: <strong>{user.email}</strong> ({roleLabel(user.role)})</p>
          <button className="more-sheet-action" type="button" onClick={() => void handleLogout()}><LogOut size={18} aria-hidden="true" />Đăng xuất</button>
        </div>
      </BottomSheet>

      <BottomSheet open={settingsOpen} onOpenChange={setSettingsOpen} restoreFocusRef={settingsButtonRef} title="Cài đặt" description="Chọn khu vực cài đặt cần quản lý.">
        <nav className={styles.settingsSheet} aria-label="Các mục cài đặt trên mobile">
          {settingsItems.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} onClick={() => setSettingsOpen(false)} />)}
        </nav>
      </BottomSheet>

      <Dialog.Root open={commandOpen} onOpenChange={setCommandOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="sheet-overlay" />
          <Dialog.Content
            className={cn("command-palette", styles.commandPalette)}
            data-motion="pop"
            onKeyDown={onCommandKeyDown}
            onOpenAutoFocus={() => {
              returnFocus.current = document.activeElement instanceof HTMLElement && document.activeElement !== document.body ? document.activeElement : null;
              setSummaryReady(Boolean(copySummaryButton()));
            }}
            onCloseAutoFocus={(event) => {
              // Radix only returns focus to a Dialog.Trigger: go back to where the user was (Ctrl+K from a
              // field), else to the header button, unless the action already moved focus (the import file picker).
              event.preventDefault();
              const back = returnFocus.current?.isConnected ? returnFocus.current : commandTriggerRef.current;
              returnFocus.current = null;
              if (!document.activeElement || document.activeElement === document.body) back?.focus();
              const run = afterCommandClose.current;
              afterCommandClose.current = null;
              run?.();
            }}
          >
            <Dialog.Title><Command size={18} aria-hidden="true" />Đi đến nhanh</Dialog.Title>
            <Dialog.Description>Tìm trang, hành động bạn có quyền dùng, hoặc dán mã đơn hàng.</Dialog.Description>
            <label className={cn("command-search", styles.commandSearch)}><Search size={18} aria-hidden="true" /><span className="sr-only">Tìm trang, hành động hoặc mã đơn</span><input ref={commandInputRef} value={commandQuery} onChange={(event) => setCommandQuery(event.target.value)} placeholder="Tên trang, hành động hoặc mã đơn…" /></label>
            <div className={cn("command-results", styles.commandResults)}>
              {commandGroups.map((group, index) => (
                <div key={group.title} className={styles.commandGroup} role="group" aria-labelledby={`${commandGroupId}-${index}`}>
                  <p id={`${commandGroupId}-${index}`} className={styles.commandGroupTitle}>{group.title}</p>
                  {group.entries.map((entry) => <CommandItem key={entry.key} entry={entry} isDefault={Boolean(commandQuery.trim()) && entry === commandGroups[0].entries[0]} onSelect={() => selectCommand(entry)} />)}
                </div>
              ))}
              {!commandGroups.length ? <p className="empty">Không có trang hay hành động nào khớp. Muốn tìm đơn, hãy dán đủ mã đơn (chỉ gồm chữ số).</p> : null}
            </div>
            <Dialog.Close className={cn("command-close", styles.commandClose)} aria-label="Đóng"><X size={18} aria-hidden="true" /></Dialog.Close>
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      <ConfirmDialog
        open={askExit}
        title="Thoát hoàn toàn Affiliate Report?"
        confirmLabel="Thoát ứng dụng"
        busy={exiting}
        onCancel={() => setAskExit(false)}
        onConfirm={() => void handleExit()}
      >
        <p>Ứng dụng sẽ đóng hoàn toàn. Bạn có thể mở lại từ Desktop hoặc Start Menu bất cứ lúc nào.</p>
      </ConfirmDialog>
    </div>
  );
}

// Shown on a 401 (no or an expired sign-in); a request from outside loopback gets a 403 instead.
export function SignInCard({ message }: { message: string }) {
  // A first run or an expired session goes straight to the sign-in page.
  useEffect(() => {
    window.location.replace(loginUrl());
  }, []);
  return (
    <main className="auth-shell">
      <section className="auth-card panel">
        <div className="brand-badge">AFF</div>
        <h1>Affiliate Report</h1>
        <p>Phiên đăng nhập đã hết hạn hoặc chưa xác thực.</p>
        <a className="button-link" href={loginUrl()}><LogIn size={17} aria-hidden="true" />Đăng nhập</a>
        <p className="hint">{message}</p>
      </section>
    </main>
  );
}

// Dùng khi không gọi được API — app bị Thoát, mạng đứt, hoặc backend lỗi. Trước đây các
// trường hợp này bị gộp chung với SignInCard và cùng hiện nút "Đăng nhập", dù backend đã
// chết hẳn nên bấm vào cũng gọi lại đúng chỗ không phản hồi. "Thử lại" mới là hành động có
// tác dụng thật.
export function ConnectionErrorCard({ message, onRetry }: { message: string; onRetry: () => void }) {
  return (
    <main className="auth-shell">
      <section className="auth-card panel">
        <div className="brand-badge brand-badge-warning"><WifiOff size={24} aria-hidden="true" /></div>
        <h1>Không kết nối được tới ứng dụng</h1>
        <p className="hint">{message}</p>
        {/* Bấm Thử lại đặt loading=true, và nhánh "if (loading)" của OperationsPage vẽ lại
            trước khi component này kịp render busy state — nên không cần disabled/nhãn riêng,
            màn hình "Đang tải…" đã là chỉ báo bận sẵn có. */}
        <button className="button-link" type="button" onClick={onRetry}><RefreshCw size={17} aria-hidden="true" />Thử lại</button>
      </section>
    </main>
  );
}
