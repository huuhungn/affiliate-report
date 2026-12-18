"use client";

import Link from "next/link";
import { Dialog } from "radix-ui";
import { usePathname, useSearchParams } from "next/navigation";
import { ReactNode, useEffect, useId, useMemo, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import { BarChart3, CalendarDays, ChevronDown, CircleDollarSign, Clapperboard, Command, Copy, Database, Download, FileSpreadsheet, Home, LogIn, LogOut, MoreHorizontal, PackageSearch, PanelLeftClose, PanelLeftOpen, RefreshCw, Search, Settings, Shield, Target, UploadCloud, Users, WifiOff, X, XCircle, type LucideIcon } from "lucide-react";
import { ApiError, CurrentUser, exitApplication, loginUrl, logout, ordersExportUrl, type MetaResponse } from "@/lib/api";
import { stillPostable, urgencyCounts } from "@/lib/samples";
import { useSampleList } from "@/lib/sample-store";
import { useNow } from "@/lib/use-now";
import { ConfirmDialog, canWrite } from "@/components/ui";
import { BottomSheet } from "@/components/primitives";
import { CloudExports } from "@/components/cloud-exports";
import { CloudNotices } from "@/components/cloud-notices";
import { addNotice, removeNotice } from "@/lib/cloud/notices";
import { useUrlFilters } from "@/components/filters";
import { currentMonth, errorMessage, formatDay, previousMonth, roleLabel, wholeMonth } from "@/lib/format";
import { orderIdQuery, orderSearchHref, periodHref } from "@/lib/filter-query";
import { routeIsActive } from "@/lib/navigation";
import { cn } from "@/lib/cn";
import { isCloud } from "@/lib/data-source";
import styles from "./app-shell.module.css";

type NavItem = { href: string; label: string; desc: string; icon: LucideIcon; roles?: Array<CurrentUser["role"]>; mobilePrimary?: boolean; sharedDeploymentOnly?: boolean };

const navGroups: Array<{ title: string; items: NavItem[] }> = [
  {
    title: "Báo cáo",
    items: [
      { href: "/", label: "Tổng quan", desc: "Hoa hồng, mục tiêu, cảnh báo", icon: Home, mobilePrimary: true },
      { href: "/analytics", label: "Phân tích", desc: "Tài chính và xu hướng", icon: BarChart3 },
      { href: "/orders", label: "Đơn hàng", desc: "Tra cứu và xuất Excel", icon: PackageSearch, mobilePrimary: true },
    ],
  },
  {
    title: "Vận hành",
    items: [
      { href: "/imports", label: "Nhập dữ liệu", desc: "Nhập tệp TikTok .xlsx", icon: UploadCloud, roles: ["operator", "owner"], mobilePrimary: true },
      { href: "/samples", label: "Hàng mẫu", desc: "Hạn lên video, đếm ngược", icon: Clapperboard },
      { href: "/targets", label: "Mục tiêu", desc: "Chỉ tiêu ngày và mục tiêu tháng", icon: Target },
      { href: "/accounts", label: "Tài khoản", desc: "Thêm, sửa và lưu trữ", icon: CircleDollarSign, roles: ["owner"] },
    ],
  },
  {
    title: "Hệ thống",
    items: [
      { href: "/settings/preferences", label: "Giao diện", desc: "Sáng, tối hoặc theo hệ thống", icon: Settings },
      { href: "/settings/data", label: "Dữ liệu", desc: "Xóa, sao lưu, khôi phục", icon: Database, roles: ["owner"] },
      { href: "/settings/sync", label: "Thiết bị & đồng bộ", desc: "Chuyển dữ liệu bằng gói mã hóa", icon: RefreshCw, roles: ["owner"] },
      { href: "/settings/cloud", label: "Chuyển lên đám mây", desc: "Chuyển dữ liệu cũ, sao lưu hoặc xoá dữ liệu đám mây", icon: UploadCloud, roles: ["owner"] },
      { href: "/settings/update", label: "Cập nhật", desc: "Kiểm tra và cài bản mới", icon: FileSpreadsheet, roles: ["owner"] },
      { href: "/settings/users", label: "Người dùng", desc: "Vai trò và phạm vi tài khoản", icon: Users, roles: ["owner"], sharedDeploymentOnly: true },
    ],
  },
];

// Bản cài trên máy chỉ có đúng một danh tính: auth.py trả local_principal() bất kể session
// token, nên không có ai để phân vai và "Đăng xuất" không đăng xuất được gì — bấm xong chỉ
// tải lại trang rồi quay về đúng chỗ cũ. Ẩn cả cụm đó đi thay vì bày ra rồi không làm gì.
// Chế độ oidc dùng chung vẫn cần đủ, nên gate theo auth_method chứ không xoá.
export function isSharedDeployment(user: CurrentUser) {
  return user.auth_method !== "local";
}

function allowedItems(user: CurrentUser) {
  const shared = isSharedDeployment(user);
  return navGroups
    .map((group) => ({
      ...group,
      items: group.items.filter((item) => (!item.roles || item.roles.includes(user.role)) && (shared || !item.sharedDeploymentOnly)),
    }))
    .filter((group) => group.items.length);
}

// Pages whose URL carries the report filters, so "current filters" and a period switch mean something there.
const REPORT_ROUTES = ["/", "/analytics", "/orders"];

type CommandEntry = { key: string; label: string; desc: string; icon: LucideIcon; href?: string; download?: string; current?: boolean; afterClose?: () => void };

// The summary needs the dashboard's loaded numbers, so the palette presses the dashboard's own copy
// button (same text, clipboard fallback and status message) instead of building a second copy.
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
  const name = badge ? `${item.label}, ${badge} cần đăng gấp` : item.label;
  return (
    <Link href={item.href} aria-current={active ? "page" : undefined} aria-label={iconOnly ? name : undefined} title={iconOnly ? name : undefined} onClick={onClick} className={compact ? "mobile-nav-link" : undefined} data-active={active || undefined}>
      <Icon className="nav-icon" size={compact ? 20 : 18} aria-hidden="true" />
      <span><strong>{item.label}</strong>{compact ? null : <small>{item.desc}</small>}</span>
      <NavBadge count={badge} />
      {badge && !iconOnly ? <span className="sr-only">, {badge} cần đăng gấp</span> : null}
    </Link>
  );
}

/** Open samples overdue or due within 3 days, for the badge on "Hàng mẫu"; 0 while loading or when the list fails. */
function useUrgentSampleCount() {
  const now = useNow(60_000);
  const counts = urgencyCounts((useSampleList() ?? []).filter((task) => stillPostable(task, now)), now);
  return counts.overdue + counts.urgent;
}

export function AppShell({ user, appVersion, runtimePlatform, heading, children, collapsed = false, onCollapsedChange }: { user: CurrentUser; appVersion?: string; runtimePlatform?: MetaResponse["runtime_platform"]; heading?: ReactNode; children: ReactNode; collapsed?: boolean; onCollapsedChange?: (collapsed: boolean) => Promise<void> }) {
  const pathname = usePathname();
  const groups = useMemo(() => allowedItems(user), [user]);
  const allItems = groups.flatMap((group) => group.items);
  const primaryMobile = allItems.filter((item) => item.mobilePrimary).slice(0, 3);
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
  const [commandQuery, setCommandQuery] = useState("");
  const [savingSidebar, setSavingSidebar] = useState(false);
  const moreButtonRef = useRef<HTMLButtonElement>(null);
  const settingsButtonRef = useRef<HTMLButtonElement>(null);
  const sharedDeployment = isSharedDeployment(user);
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
  const moreUrgent = moreItems.reduce((sum, item) => sum + badgeFor(item), 0);
  const reportPage = REPORT_ROUTES.some((href) => routeIsActive(pathname, href));
  const orderId = orderIdQuery(commandQuery);
  const actions: CommandEntry[] = [];
  if (canWrite(user)) actions.push({ key: "import", label: "Nhập file TikTok", desc: "Mở trang nhập, sẵn sàng chọn tệp .xlsx", icon: UploadCloud, href: "/imports?pick=file" });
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
  if (summaryReady) actions.push({ key: "copy-summary", label: "Sao chép tóm tắt", desc: "Chép số liệu Tổng quan đang xem để dán vào Zalo", icon: Copy, afterClose: () => copySummaryButton()?.click() });
  const pages: CommandEntry[] = allItems.map((item) => ({ key: item.href, label: item.label, desc: item.desc, icon: item.icon, href: item.href, current: routeIsActive(pathname, item.href) }));
  const matches = (entry: CommandEntry) => `${entry.label} ${entry.desc}`.toLocaleLowerCase("vi").includes(commandQuery.trim().toLocaleLowerCase("vi"));
  const commandGroups = [
    { title: "Hành động", entries: [...(orderId ? [{ key: "order", label: `Tìm đơn ${orderId}`, desc: "Mở Đơn hàng và tìm theo mã này", icon: PackageSearch, href: orderSearchHref(orderId, searchParams.toString()) }] : []), ...actions.filter(matches)] },
    { title: "Trang", entries: pages.filter(matches) },
  ].filter((group) => group.entries.length);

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
            {sharedDeployment ? <button type="button" onClick={() => void handleLogout()} aria-label="Đăng xuất" title={collapsed ? "Đăng xuất" : undefined}><LogOut size={16} aria-hidden="true" /><span>Đăng xuất</span></button> : null}
            {runtimePlatform !== "android" && user.desktop_app && user.desktop_control_token ? <button className="exit-button" type="button" onClick={() => setAskExit(true)} disabled={exiting} aria-label="Thoát ứng dụng" title={collapsed ? "Thoát ứng dụng" : undefined}><XCircle size={16} aria-hidden="true" /><span>{exiting ? "Đang thoát…" : "Thoát"}</span></button> : null}
          </div>
        </div>
      </aside>

      <main className="cockpit-main">
        <div className="workspace-frame">
          <header className="cockpit-header">
            {heading}
            <div className="header-actions">
              <button ref={commandTriggerRef} className={cn("command-trigger", styles.commandTrigger)} type="button" onClick={() => setCommandOpen(true)} aria-label="Tìm nhanh" aria-keyshortcuts="Control+K Meta+K">
                <Search size={16} aria-hidden="true" /><span>Tìm nhanh</span><kbd>Ctrl K</kbd>
              </button>
              {sharedDeployment ? (
                <div className="user-menu" role="group" aria-label="Tài khoản hiện tại">
                  <Shield size={16} aria-hidden="true" />
                  <span className="user-email" title={user.email}>{user.email}</span>
                  <strong>{roleLabel(user.role)}</strong>
                </div>
              ) : null}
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
          <div className="workspace-content"><CloudExports /><CloudNotices />{children}</div>
        </div>
      </main>

      <nav className="mobile-bottom-nav" aria-label="Điều hướng nhanh mobile">
        {primaryMobile.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} compact badge={badgeFor(item)} />)}
        <button ref={moreButtonRef} className="mobile-nav-link" type="button" aria-haspopup="dialog" aria-expanded={moreOpen} aria-current={moreActive ? "page" : undefined} onClick={() => setMoreOpen(true)}>
          <MoreHorizontal size={20} aria-hidden="true" />
          <span><strong>Thêm</strong>{moreUrgent ? <span className="sr-only">, {moreUrgent} hàng mẫu cần đăng gấp</span> : null}</span>
          <NavBadge count={moreUrgent} />
        </button>
      </nav>

      <BottomSheet open={moreOpen} onOpenChange={setMoreOpen} restoreFocusRef={moreButtonRef} title="Thêm mục" description="Các khu vực ít dùng hơn trong trung tâm vận hành.">
        <div className="more-sheet-list">
          {moreItems.map((item) => <NavLink key={item.href} item={item} active={routeIsActive(pathname, item.href)} onClick={() => setMoreOpen(false)} badge={badgeFor(item)} />)}
          {sharedDeployment ? <button className="more-sheet-action" type="button" onClick={() => void handleLogout()}><LogOut size={18} aria-hidden="true" />Đăng xuất</button> : null}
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

// Chỉ dùng khi backend trả 401 — trong bản cài một danh tính, principal_from_session()
// luôn trả về local_principal() bất kể session, nên 401 KHÔNG BAO GIỜ xảy ra ở đó (trừ khi
// truy cập ngoài loopback, việc đó trả 403 riêng). 401 chỉ nổi lên ở bản triển khai OIDC
// dùng chung khi phiên hết hạn — nút Đăng nhập lúc đó thật sự làm được việc.
export function SignInCard({ message }: { message: string }) {
  // The cloud mode has its own sign-in page: a first run or an expired session goes straight there.
  useEffect(() => {
    if (isCloud()) window.location.replace(loginUrl());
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
