"use client";

import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { FormEvent, ReactNode, useEffect, useId, useMemo, useRef, useState } from "react";
import { SlidersHorizontal, X } from "lucide-react";
import { formatDay, firstDayOfMonth, lastDayOfMonth, currentMonth, lastDays, previousMonth, statusLabel, wholeMonth } from "@/lib/format";
import { buildFilterHref, orderPageSize } from "@/lib/filter-query";
import { AccountIdentity } from "@/components/account-identity";
import type { AccountDirectory } from "@/lib/account-directory";
import { useNarrowViewport } from "@/lib/use-media-query";

export type UrlFilters = {
  month: string;
  start: string;
  end: string;
  accounts: string[];
  statuses: string[];
  search: string;
  productIds: string[];
  shopIds: string[];
  page: number;
  size: number;
  sort: string;
  direction: "asc" | "desc";
};

/** "Every account" reads the overall KPI. With a single account that is the same scope, so name it: its own KPI counts. */
export function nameOnlyAccount(filters: UrlFilters, accounts: string[]): UrlFilters {
  return accounts.length === 1 && !filters.accounts.length ? { ...filters, accounts } : filters;
}

export function useUrlFilters() {
  const params = useSearchParams();
  const narrowViewport = useNarrowViewport();
  // Có phạm vi ngày mà không có month thì tháng KPI phải bám theo phạm vi đó, không phải
  // tháng hiện tại — nếu không trang Mục tiêu sẽ sửa KPI tháng 8 trong khi đang lọc tháng 3.
  const month = params.get("month") || params.get("start")?.slice(0, 7) || currentMonth();
  return useMemo<UrlFilters>(() => ({
    month,
    start: params.get("start") || firstDayOfMonth(month),
    end: params.get("end") || lastDayOfMonth(month),
    accounts: params.getAll("account"),
    statuses: params.getAll("status"),
    search: params.get("search") || "",
    // Trimmed and without blanks or repeats, like the API reads them.
    productIds: Array.from(new Set(params.getAll("product_id").map((id) => id.trim()).filter(Boolean))),
    shopIds: Array.from(new Set(params.getAll("shop_id").map((id) => id.trim()).filter(Boolean))),
    page: Math.max(1, Number(params.get("page") || "1") || 1),
    size: orderPageSize(params.get("size"), narrowViewport),
    sort: params.get("sort") || "",
    direction: params.get("direction") === "asc" ? "asc" : "desc",
  }), [month, narrowViewport, params]);
}

export function FilterBar({ accounts, directory, statuses, showSearch = false, actions }: { accounts: string[]; directory: AccountDirectory; statuses: string[]; showSearch?: boolean; actions?: ReactNode }) {
  const filters = useUrlFilters();
  const initialFilters = {
    ...filters,
    accounts: filters.accounts.length ? filters.accounts : accounts,
    statuses: statuses.length ? (filters.statuses.length ? filters.statuses : statuses) : [],
  };
  // The default page size follows the viewport; crossing the breakpoint must not drop an open draft.
  const filterKey = JSON.stringify({ filters: { ...filters, size: null }, accounts, statuses });
  return <FilterForm filterKey={filterKey} accounts={accounts} directory={directory} statuses={statuses} showSearch={showSearch} actions={actions} initialFilters={initialFilters} />;
}

function FilterForm({ accounts, directory, statuses, showSearch = false, actions, initialFilters: applied, filterKey }: { filterKey: string; accounts: string[]; directory: AccountDirectory; statuses: string[]; showSearch?: boolean; actions?: ReactNode; initialFilters: UrlFilters }) {
  const router = useRouter();
  const pathname = usePathname();
  const filterBodyId = useId();
  const [draft, setDraft] = useState(applied);
  const [error, setError] = useState("");
  const [filtersOpen, setFiltersOpen] = useState(false);
  const toggleRef = useRef<HTMLButtonElement>(null);
  const backdropRef = useRef<HTMLButtonElement>(null);
  // Narrow screens show this panel as a sheet over the page, and Escape (which Android's Back sends too) closes it like
  // any other layer. A Radix layer above it takes the key first. Wide screens have no backdrop: the panel is part of the page.
  useEffect(() => {
    if (!filtersOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing) return;
      if (!backdropRef.current?.getClientRects().length) return;
      event.preventDefault();
      setFiltersOpen(false);
      toggleRef.current?.focus();
    }
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [filtersOpen]);
  // Another scope arrived: start over from it, but keep the form mounted so the button just pressed keeps the focus.
  const [draftKey, setDraftKey] = useState(filterKey);
  if (draftKey !== filterKey) {
    setDraftKey(filterKey);
    setDraft(applied);
    setError("");
    setFiltersOpen(false);
  }
  const monthStart = draft.month ? firstDayOfMonth(draft.month) : "";
  const monthEnd = draft.month ? lastDayOfMonth(draft.month) : "";
  // The picker names a month only when the range is that month; a custom range leaves it empty.
  const wholeMonthShown = draft.start === monthStart && draft.end === monthEnd;
  const allAccountsSelected = accounts.length > 0 && draft.accounts.length === accounts.length;
  const allStatusesSelected = statuses.length > 0 && draft.statuses.length === statuses.length;
  // The closed bar says what the numbers below are filtered by, so it reads the applied scope and never the open draft.
  const everyAccount = accounts.length > 0 && applied.accounts.length === accounts.length;
  const everyStatus = statuses.length > 0 && applied.statuses.length === statuses.length;
  const narrowedScopes = Number(accounts.length > 0 && !everyAccount) + Number(Boolean(statuses.length) && !everyStatus) + Number(Boolean(applied.search))
    + Number(applied.productIds.length > 0) + Number(applied.shopIds.length > 0);
  const compactSummary = [
    `${formatDay(applied.start)} – ${formatDay(applied.end)}`,
    !accounts.length ? "Chưa có tài khoản" : everyAccount ? "Tất cả tài khoản" : applied.accounts.length === 1 ? directory.label(applied.accounts[0]) : `${applied.accounts.length}/${accounts.length} tài khoản`,
    statuses.length ? (everyStatus ? "Tất cả trạng thái" : `${applied.statuses.length}/${statuses.length} trạng thái`) : null,
  ].filter(Boolean).join(" · ");

  // Khoảng hay dùng nhất, để không phải bấm tay ba ô ngày mỗi lần. Nằm ngoài phần thu gọn vì
  // đây là thao tác thường xuyên nhất — bắt mở bộ lọc ra chỉ để đổi sang "30 ngày" là thừa.
  const quickRanges: Array<{ label: string; range: { start: string; end: string; month: string } }> = [
    { label: "7 ngày", range: lastDays(7) },
    { label: "30 ngày", range: lastDays(30) },
    { label: "Tháng này", range: wholeMonth(currentMonth()) },
    { label: "Tháng trước", range: wholeMonth(previousMonth()) },
  ];

  function applyQuickRange(range: { start: string; end: string; month: string }) {
    setError("");
    const nextDraft = { ...draft, ...range, page: 1 };
    setDraft(nextDraft);
    setFiltersOpen(false);
    router.push(buildFilterHref(pathname, nextDraft, accounts, statuses));
  }

  /** The month follows the end date, so a range is never filed under the month picked before it. */
  function setDate(key: "start" | "end", value: string) {
    setDraft((current) => {
      const next = { ...current, [key]: value };
      return next.end ? { ...next, month: next.end.slice(0, 7) } : next;
    });
  }

  function toggle(list: "accounts" | "statuses", value: string) {
    setError("");
    setDraft((current) => ({ ...current, [list]: current[list].includes(value) ? current[list].filter((item) => item !== value) : [...current[list], value] }));
  }

  function toggleAll(list: "accounts" | "statuses", values: string[]) {
    setError("");
    setDraft((current) => ({ ...current, [list]: current[list].length === values.length ? [] : values }));
  }

  function reset() {
    const month = currentMonth();
    const nextDraft: UrlFilters = { month, start: firstDayOfMonth(month), end: lastDayOfMonth(month), accounts, statuses, search: "", productIds: [], shopIds: [], page: 1, size: 100, sort: "", direction: "desc" };
    setError("");
    setDraft(nextDraft);
    setFiltersOpen(false);
    router.replace(buildFilterHref(pathname, nextDraft, accounts, statuses));
  }

  function apply(event: FormEvent) {
    event.preventDefault();
    if (!draft.accounts.length) return setError("Hãy chọn ít nhất một tài khoản.");
    if (statuses.length && !draft.statuses.length) return setError("Hãy chọn ít nhất một trạng thái.");
    setError("");
    setFiltersOpen(false);
    router.push(buildFilterHref(pathname, draft, accounts, statuses));
  }

  return (
    <form className="command-bar panel" aria-label="Phạm vi báo cáo" onSubmit={apply}>
      {/* Mở sẵn toàn bộ bộ lọc ngốn gần 300px trên mọi màn hình, đẩy số liệu xuống dưới nếp
          gấp. Mặc định chỉ hiện một dòng tóm tắt phạm vi đang xem; bấm mới mở ra để chỉnh. */}
      <div className="filter-head">
        <button ref={toggleRef} className="filter-toggle" type="button" aria-expanded={filtersOpen} aria-controls={filterBodyId} onClick={() => setFiltersOpen((open) => !open)}>
          <SlidersHorizontal size={18} aria-hidden="true" />
          <span className="filter-summary"><strong>Phạm vi báo cáo</strong><small>{compactSummary}</small></span>
          {narrowedScopes ? <span className="filter-count" aria-label={`${narrowedScopes} nhóm bộ lọc đang thu hẹp`}>{narrowedScopes}</span> : null}
          <span className="filter-toggle-action" aria-hidden="true">{filtersOpen ? "Thu gọn" : "Chỉnh sửa"}</span>
        </button>
        <div className="segmented" role="group" aria-label="Khoảng thời gian nhanh">
          {quickRanges.map((quick) => {
            const active = quick.range.start === applied.start && quick.range.end === applied.end;
            return <button key={quick.label} type="button" aria-pressed={active} onClick={() => applyQuickRange(quick.range)}>{quick.label}</button>;
          })}
        </div>
        {actions ? <div className="filter-head-actions">{actions}</div> : null}
      </div>
      {filtersOpen ? <button ref={backdropRef} className="mobile-filter-overlay" type="button" aria-label="Đóng bộ lọc" onClick={() => setFiltersOpen(false)} /> : null}
      <div id={filterBodyId} className={`filter-body${filtersOpen ? " is-open" : ""}`}>
        <div className="mobile-filter-sheet-head">
          <span><SlidersHorizontal size={18} aria-hidden="true" /><strong>Bộ lọc báo cáo</strong></span>
          <button type="button" onClick={() => setFiltersOpen(false)} aria-label="Đóng bộ lọc"><X size={18} aria-hidden="true" /></button>
        </div>
        <div className="field compact">
          <label htmlFor="target-month">Tháng báo cáo</label>
          <input
            id="target-month"
            type="month"
            value={wholeMonthShown ? draft.month : ""}
            aria-describedby={wholeMonthShown ? undefined : "custom-range"}
            onChange={(event) => {
              const next = event.target.value;
              if (!next) return;
              setDraft((current) => ({ ...current, month: next, start: firstDayOfMonth(next), end: lastDayOfMonth(next) }));
            }}
          />
          {wholeMonthShown ? null : <small id="custom-range">Tuỳ chọn theo ngày</small>}
        </div>
        <div className="field compact">
          <label htmlFor="start-date">Từ ngày</label>
          <input id="start-date" type="date" value={draft.start} max={draft.end || monthEnd || undefined} onChange={(event) => setDate("start", event.target.value)} />
        </div>
        <div className="field compact">
          <label htmlFor="end-date">Đến ngày</label>
          <input id="end-date" type="date" value={draft.end} min={draft.start || monthStart || undefined} onChange={(event) => setDate("end", event.target.value)} />
        </div>
        {showSearch ? (
          <div className="field compact">
            <label htmlFor="order-search">Tìm đơn/SKU</label>
            <input id="order-search" value={draft.search} onChange={(event) => setDraft((current) => ({ ...current, search: event.target.value }))} placeholder="Mã đơn, SKU, sản phẩm" />
          </div>
        ) : null}
        <fieldset className="filter-stack">
          <legend className="field-label">Tài khoản</legend>
          <div className="account-options">
            <label className="account-option select-all-option">
              <input type="checkbox" checked={allAccountsSelected} onChange={() => toggleAll("accounts", accounts)} />
              Tất cả tài khoản
            </label>
            {accounts.map((account) => (
              <label className="account-option" key={account}>
                <input type="checkbox" checked={draft.accounts.includes(account)} onChange={() => toggle("accounts", account)} />
                <AccountIdentity directory={directory} code={account} />
              </label>
            ))}
          </div>
        </fieldset>
        {statuses.length ? (
          <fieldset className="filter-stack">
            <legend className="field-label">Trạng thái</legend>
            <div className="account-options">
              <label className="account-option select-all-option">
                <input type="checkbox" checked={allStatusesSelected} onChange={() => toggleAll("statuses", statuses)} />
                Tất cả trạng thái
              </label>
              {statuses.map((status) => (
                <label className="account-option" key={status}>
                  <input type="checkbox" checked={draft.statuses.includes(status)} onChange={() => toggle("statuses", status)} />
                  {statusLabel(status)}
                </label>
              ))}
            </div>
          </fieldset>
        ) : null}
        <div className="filter-actions">
          {/* In the sheet, beside the button that raised it: below the form it sat behind the sheet. */}
          {error ? <p className="filter-error" role="alert">{error}</p> : null}
          <button className="primary" type="submit">Áp dụng bộ lọc</button>
          <button type="button" onClick={reset}>Đặt lại</button>
        </div>
      </div>
    </form>
  );
}
