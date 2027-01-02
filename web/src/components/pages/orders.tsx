"use client";

import Link from "next/link";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { ChevronLeft, ChevronRight, Columns3, Copy, Download, FileDown, PackageSearch, Search, X } from "lucide-react";
import { OrderRow, OrderTotals, OrderVersionRow, loadOrderIds, loadOrderVersions, loadOrders, ordersExportUrl } from "@/lib/api";
import { UrlFilters } from "@/components/filters";
import { ORDER_PAGE_SIZES } from "@/lib/filter-query";
import { DataRangeHint } from "@/components/data-range-hint";
import { LoadError, Skeleton, StatusBadge } from "@/components/ui";
import { useApi } from "@/lib/use-api";
import { copyText } from "@/lib/clipboard";
import { buildCsv } from "@/lib/csv";
import { errorMessage, formatDateTime, formatMoney, integer, statusLabel } from "@/lib/format";
import { AccountIdentity } from "@/components/account-identity";
import type { AccountDirectory } from "@/lib/account-directory";
import { useMediaQuery } from "@/lib/use-media-query";
import styles from "./orders.module.css";

// TikTok trả giá trị thô tiếng Anh (vd. "Affiliate", "Standard"), khác hẳn `status` vốn đã có
// statusLabel() dịch sẵn. Thiếu khoá nào thì rơi xuống giá trị gốc — không giấu giá trị lạ.
const ORDER_TYPE_LABELS: Record<string, string> = {
  affiliate: "Tiếp thị liên kết",
};

const COMMISSION_TYPE_LABELS: Record<string, string> = {
  standard: "Tiêu chuẩn",
};

function orderTypeLabel(value: string | null | undefined) {
  if (!value) return "—";
  return ORDER_TYPE_LABELS[value.trim().toLowerCase()] ?? value;
}

function commissionTypeLabel(value: string | null | undefined) {
  if (!value) return "—";
  return COMMISSION_TYPE_LABELS[value.trim().toLowerCase()] ?? value;
}

function downloadCsv(name: string, rows: OrderRow[]) {
  const columns: Array<keyof OrderRow> = ["account", "order_id", "sku_id", "product_name", "shop_name", "status", "order_date", "gmv", "units_sold", "units_refunded", "estimated_commission", "final_received", "version", "created_at"];
  const url = URL.createObjectURL(new Blob([buildCsv(columns, rows)], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  URL.revokeObjectURL(url);
}

type OrderColumnKey = "account" | "order_id" | "sku_id" | "product_name" | "status" | "order_date" | "units_sold" | "gmv" | "estimated_commission" | "details";

type OrderColumn = {
  key: OrderColumnKey;
  label: string;
  sort?: string;
  className?: string;
};

// Money sits before the ids, so a laptop shows it without scrolling the table sideways.
const ORDER_COLUMNS: OrderColumn[] = [
  { key: "order_date", label: "Ngày", sort: "order_date", className: styles.dateColumn },
  { key: "account", label: "Tài khoản", sort: "account", className: styles.accountColumn },
  { key: "product_name", label: "Sản phẩm", sort: "product_name" },
  { key: "status", label: "Trạng thái", sort: "status" },
  { key: "units_sold", label: "SL bán", sort: "units_sold", className: styles.numericColumn },
  { key: "gmv", label: "GMV", sort: "gmv", className: styles.numericColumn },
  { key: "estimated_commission", label: "Hoa hồng ước tính", sort: "estimated_commission", className: styles.numericColumn },
  { key: "order_id", label: "Mã đơn", sort: "order_id", className: styles.idColumn },
  { key: "sku_id", label: "SKU", sort: "sku_id", className: styles.idColumn },
  { key: "details", label: "Chi tiết" },
];

const HIDDEN_COLUMNS_KEY = "ar.orders.hiddenColumns";

/** Column choice of this device; hidden keys are stored, so a column added later still shows up. */
function storedColumns(): OrderColumnKey[] {
  const all = ORDER_COLUMNS.map((column) => column.key);
  try {
    const hidden: unknown = JSON.parse(window.localStorage.getItem(HIDDEN_COLUMNS_KEY) ?? "[]");
    return Array.isArray(hidden) ? all.filter((key) => !hidden.includes(key)) : all;
  } catch {
    return all;
  }
}

function orderCell(column: OrderColumnKey, row: OrderRow, index: number, directory: AccountDirectory) {
  switch (column) {
    case "account": return <AccountIdentity directory={directory} code={row.account} />;
    case "order_id": return row.order_id ? <span className={styles.code}>{row.order_id}</span> : "—";
    case "sku_id": return row.sku_id ? <span className={styles.code}>{row.sku_id}</span> : "—";
    case "product_name": return <span className={`${styles.productCell} product-cell`} title={row.product_name ?? undefined}>{row.product_name ?? "—"}</span>;
    case "status": return <StatusBadge status={row.status} />;
    case "order_date": return formatDateTime(row.order_date);
    case "units_sold": return row.units_sold == null ? "—" : integer.format(row.units_sold);
    case "gmv": return formatMoney(row.gmv);
    case "estimated_commission": return <span title="Hoa hồng ước tính theo file gốc, chưa trừ đơn Không đủ điều kiện">{formatMoney(row.estimated_commission)}</span>;
    case "details": return <OrderDetails row={row} index={index} />;
  }
}

export function OrdersPage({ filters, directory }: { filters: UrlFilters; directory: AccountDirectory }) {
  return (
    <>
      {/* Outside the list: it keeps the focus while the rows of a new search load. */}
      <OrderSearch applied={filters.search} />
      <OrderList filters={filters} directory={directory} />
    </>
  );
}

function OrderSearch({ applied }: { applied: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const input = useRef<HTMLInputElement>(null);
  const [text, setText] = useState(applied);
  // Another search arrived (Back, the command palette, a saved view): the field follows it.
  const [shown, setShown] = useState(applied);
  if (shown !== applied) {
    setShown(applied);
    setText(applied);
  }

  function search(value: string) {
    const query = new URLSearchParams(searchParams.toString());
    if (value) query.set("search", value);
    else query.delete("search");
    query.set("page", "1");
    router.push(`${pathname}?${query.toString()}`);
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    search(text.trim());
  }

  function clear() {
    setText("");
    if (applied) search("");
    input.current?.focus();
  }

  return (
    <form role="search" className={styles.search} onSubmit={submit}>
      <span className={styles.searchField}>
        <input ref={input} type="search" enterKeyHint="search" maxLength={200} aria-label="Tìm đơn/SKU" placeholder="Mã đơn, SKU, sản phẩm" value={text} onChange={(event) => setText(event.target.value)} />
        {text || applied ? <button type="button" aria-label="Xoá tìm kiếm" onClick={clear}><X size={16} aria-hidden="true" /></button> : null}
      </span>
      <button type="submit"><Search size={16} aria-hidden="true" />Tìm</button>
      {applied && text.trim() !== applied ? <p className={styles.searchApplied}>Danh sách vẫn đang lọc theo “{applied}”.</p> : null}
    </form>
  );
}

function OrderList({ filters, directory }: { filters: UrlFilters; directory: AccountDirectory }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  // The same breakpoint as orders.module.css, which swaps the table for cards.
  const cards = useMediaQuery("(max-width: 900px)");
  const [visibleColumns, setVisibleColumns] = useState<OrderColumnKey[]>(storedColumns);
  const { data, error, loading, stale, retry } = useApi<Awaited<ReturnType<typeof loadOrders>>>(
    `orders:${JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end, filters.search, filters.productIds, filters.shopIds, filters.page, filters.size, filters.sort, filters.direction])}`,
    () => loadOrders({
      accounts: filters.accounts,
      statuses: filters.statuses,
      start: filters.start,
      end: filters.end,
      search: filters.search,
      productIds: filters.productIds,
      shopIds: filters.shopIds,
      limit: filters.size,
      offset: (filters.page - 1) * filters.size,
      sort: filters.sort || undefined,
      direction: filters.sort ? filters.direction : undefined,
    }),
    "Không thể tải đơn hàng.",
    // Paging and sorting keep the toolbar and the previous rows on screen (dimmed) instead of swapping in a skeleton;
    // another filter starts from a skeleton, so the totals and exports never mix two scopes.
    { keepScope: JSON.stringify([filters.accounts, filters.statuses, filters.start, filters.end, filters.search, filters.productIds, filters.shopIds]) },
  );

  function navigate(changes: Record<string, string | null>) {
    const query = new URLSearchParams(searchParams.toString());
    Object.entries(changes).forEach(([key, value]) => (value === null ? query.delete(key) : query.set(key, value)));
    router.push(`${pathname}?${query.toString()}`);
  }

  function removeIdFilter(key: "product_id" | "shop_id", id: string) {
    const query = new URLSearchParams(searchParams.toString());
    const kept = query.getAll(key).filter((value) => value.trim() !== id);
    query.delete(key);
    kept.forEach((value) => query.append(key, value));
    query.set("page", "1");
    router.push(`${pathname}?${query.toString()}`);
  }

  function toggleSort(column: string) {
    const next = filters.sort === column && filters.direction === "desc" ? "asc" : "desc";
    navigate({ sort: column, direction: next, page: "1" });
  }

  function toggleColumn(column: OrderColumnKey) {
    const next = visibleColumns.includes(column) ? visibleColumns.filter((item) => item !== column) : [...visibleColumns, column];
    setVisibleColumns(next);
    try {
      window.localStorage.setItem(HIDDEN_COLUMNS_KEY, JSON.stringify(ORDER_COLUMNS.map((item) => item.key).filter((key) => !next.includes(key))));
    } catch {
      // Storage blocked: the choice lasts until the page is left, as before.
    }
  }

  const activeColumns = useMemo(
    () => ORDER_COLUMNS.filter((column) => visibleColumns.includes(column.key)),
    [visibleColumns],
  );

  // A link past the last page (stale bookmark, rows undone since) moves to the last page; replace keeps Back usable.
  // Only a fresh response moves the page: a cached one may predate orders another client added since, and when
  // the refresh fails the error shows instead of a move based on the cache.
  const lastPage = data?.total ? Math.ceil(data.total / filters.size) : 0;
  const pastLastPage = lastPage > 0 && filters.page > lastPage;
  useEffect(() => {
    if (!pastLastPage || stale || error) return;
    const query = new URLSearchParams(searchParams.toString());
    query.set("page", String(lastPage));
    // Pin the size the page count was computed with, like the pager buttons do.
    query.set("size", String(filters.size));
    router.replace(`${pathname}?${query.toString()}`);
  }, [pastLastPage, stale, error, lastPage, filters.size, pathname, router, searchParams]);

  if (error && !data) return <LoadError message={error} onRetry={retry} />;
  if (loading || !data || pastLastPage) return <Skeleton rows={1} tall label="Đang tải đơn hàng" />;
  const orders = data.items;
  const total = data.total;
  const totalPages = Math.max(1, Math.ceil(total / filters.size));
  const page = Math.min(filters.page, totalPages);
  const startRow = total ? data.offset + 1 : 0;
  const endRow = Math.min(data.offset + orders.length, total);
  const idFilters = [
    ...filters.productIds.map((id) => ({ key: "product_id" as const, id, label: "Sản phẩm", name: orders.find((row) => row.product_id === id)?.product_name || id })),
    ...filters.shopIds.map((id) => ({ key: "shop_id" as const, id, label: "Cửa hàng", name: id })),
  ];
  const scope = { accounts: filters.accounts, statuses: filters.statuses, start: filters.start, end: filters.end, search: filters.search, productIds: filters.productIds, shopIds: filters.shopIds };

  // On a phone the toolbar is one button unless it holds filter chips; under the list it leaves the first screen to the orders.
  const toolbarBelow = cards && !idFilters.length;
  const toolbar = (
  <div className={`${styles.toolbar} orders-sticky-toolbar`} aria-label="Thanh thao tác đơn hàng">
    {/* Accounts, statuses and dates are in the scope bar right above; only what it does not say is repeated here. */}
    {idFilters.length ? <div className={styles.filterSummary} role="group" aria-label="Bộ lọc đang áp dụng">
      <span className={styles.toolbarLabel}>Đang lọc</span>
      <div className={styles.chipList}>
        {idFilters.map(({ key, id, label, name }) => (
          <button className={styles.removableChip} type="button" key={`${key}:${id}`} aria-label={`Bỏ lọc ${label.toLowerCase()} ${name}`} onClick={() => removeIdFilter(key, id)}>
            {label} {name}
            <X size={14} aria-hidden="true" />
          </button>
        ))}
      </div>
    </div> : null}
    {/* The cards of a small screen always show the same fields. */}
    {cards ? null : (
      <details className={`${styles.columnControls} column-controls`}>
        <summary><Columns3 size={16} aria-hidden="true" /> Cột hiển thị ({integer.format(activeColumns.length)}/{integer.format(ORDER_COLUMNS.length)})</summary>
        <div className={styles.columnGrid}>
          {ORDER_COLUMNS.map((column) => (
            <label className={styles.columnToggle} key={column.key}>
              <input type="checkbox" checked={visibleColumns.includes(column.key)} onChange={() => toggleColumn(column.key)} />
              {column.label}
            </label>
          ))}
        </div>
      </details>
    )}
    <div className={styles.toolbarActions}>
      {/* Same as the empty export: aria-disabled keeps it focusable so the reason can be heard. */}
      <button
        className={styles.secondaryAction}
        type="button"
        aria-disabled={orders.length && !stale ? undefined : "true"}
        aria-describedby={orders.length && !stale ? undefined : "orders-csv-reason"}
        onClick={() => { if (orders.length && !stale) downloadCsv(`orders-${filters.start}-${filters.end}.csv`, orders); }}
      >
        <FileDown size={16} aria-hidden="true" />
        CSV trang này
      </button>
      {orders.length && !stale ? null : <small className={styles.exportReason} id="orders-csv-reason">{stale ? "Đang tải trang này, chờ một chút rồi tải CSV." : "Trang này không có đơn để tải CSV."}</small>}
    </div>
  </div>
  );

  return (
    <section className={`${styles.page} orders-workflow-page`}>
      {error ? <LoadError inline message={error} onRetry={retry} /> : null}
      <div className={styles.heading}>
        <div>
          <p className="section-label">Danh sách đơn hàng</p>
          <h2>{integer.format(total)} đơn trong bộ lọc</h2>
          {total ? <FilterTotals totals={data.totals} /> : null}
          <p className={`subtle ${styles.rowRange}`}>Dòng {integer.format(startRow)}–{integer.format(endRow)} · Trang {integer.format(page)}/{integer.format(totalPages)}</p>
        </div>
        <div className={styles.headingActions}>
          {total ? (
            <a className={`${styles.primaryAction} button-link`} download="affiliate-orders.xlsx" href={ordersExportUrl(scope)}>
              <Download size={16} aria-hidden="true" />
              Xuất Excel
            </a>
          ) : (
            // A link cannot be disabled and an empty workbook is never useful. aria-disabled (not `disabled`)
            // keeps the button in the tab order so keyboard and screen reader users hear why; it has no action.
            <>
              <button className={`${styles.primaryAction} button-link`} type="button" aria-disabled="true" aria-describedby="orders-export-reason">
                <Download size={16} aria-hidden="true" />
                Xuất Excel
              </button>
              <small className={styles.exportReason} id="orders-export-reason">Không có đơn trong bộ lọc để xuất.</small>
            </>
          )}
          {/* Keyed by the filter: cached data can switch scopes without a remount, and a copied list must not outlive its scope. */}
          <CopyOrderIds key={JSON.stringify(scope)} scope={scope} empty={!total} />
        </div>
      </div>

      {total ? null : <DataRangeHint range={data.data_range} searched={Boolean(filters.search || idFilters.length)} className={styles.dataRange} />}

      {toolbarBelow ? null : toolbar}

      {cards ? (
        <div
          className={`${styles.mobileList} orders-card-list`}
          role={orders.length ? "list" : undefined}
          aria-label={orders.length ? "Danh sách đơn hàng trên màn hình nhỏ" : undefined}
          aria-busy={stale || undefined}
        >
          {orders.map((row, index) => (
            <div className={`${styles.mobileCard} order-card`} role="listitem" key={`${row.business_key}-${index}`}>
              <div className={styles.mobileCardHead}>
                <div><strong><span className="sr-only">Mã đơn </span>{row.order_id ?? row.sku_id ?? `Dòng ${index + 1}`}</strong><span className={styles.mobileDate}>{formatDateTime(row.order_date)}</span></div>
                <StatusBadge status={row.status} />
              </div>
              <p className={`${styles.mobileProduct} product-cell`}>{row.product_name ?? "Chưa có tên sản phẩm"}</p>
              <dl className={styles.mobileMetrics}>
                <div><dt>GMV</dt><dd>{formatMoney(row.gmv)}</dd></div>
                <div><dt>Hoa hồng ước tính</dt><dd>{formatMoney(row.estimated_commission)}</dd></div>
              </dl>
              <div className={styles.mobileCardFoot}>
                <AccountIdentity directory={directory} code={row.account} />
                <OrderDetails row={row} index={index} />
              </div>
            </div>
          ))}
          {!orders.length ? <div className={styles.mobileEmpty}><PackageSearch size={24} aria-hidden="true" /><span>Không có đơn phù hợp. Hãy đổi bộ lọc hoặc <Link className={styles.emptyLink} href="/imports">nhập thêm tệp TikTok</Link>.</span></div> : null}
        </div>
      ) : (
        <div className={`${styles.tableWrap} orders-table`} role="region" aria-label="Danh sách đơn hàng, có thể cuộn ngang" tabIndex={0}>
          <table className={styles.table} aria-busy={stale || undefined}>
            <thead>
              <tr>{activeColumns.map((header) => {
                const active = header.sort && filters.sort === header.sort;
                return (
                  <th key={header.key} className={header.className} aria-sort={active ? (filters.direction === "asc" ? "ascending" : "descending") : undefined}>
                    {header.sort
                      ? <button type="button" className={`${styles.sortButton} sort-button`} onClick={() => toggleSort(header.sort as string)} aria-label={`Sắp xếp theo ${header.label}`}>{header.label}<span aria-hidden="true">{active ? (filters.direction === "asc" ? "↑" : "↓") : "↕"}</span></button>
                      : header.label}
                  </th>
                );
              })}</tr>
            </thead>
            <tbody>
              {orders.map((row, index) => (
                <tr key={`${row.account}-${row.order_id}-${row.sku_id}-${index}`}>
                  {activeColumns.map((column) => <td key={column.key} className={column.className}>{orderCell(column.key, row, index, directory)}</td>)}
                </tr>
              ))}
            </tbody>
          </table>
          {!orders.length ? <div className={styles.empty}><PackageSearch size={24} aria-hidden="true" /><div><strong>Không có đơn phù hợp</strong><span>Hãy đổi bộ lọc hoặc <Link className={styles.emptyLink} href="/imports">nhập thêm tệp TikTok</Link>.</span></div></div> : null}
        </div>
      )}

      {toolbarBelow ? toolbar : null}

      <nav className={`${styles.pagination} pagination`} aria-label="Phân trang đơn hàng">
        {/* Pin the effective size: the default depends on the viewport, and rotating a phone on page 2 must not change the offset. */}
        <button type="button" onClick={() => navigate({ page: String(Math.max(1, page - 1)), size: String(filters.size) })} disabled={page <= 1}><ChevronLeft size={16} aria-hidden="true" /> Trang trước</button>
        <div className={styles.pageInfo}>
          <span>Trang {integer.format(page)} / {integer.format(totalPages)}</span>
          <label className={styles.pageSize}>
            <span>Dòng mỗi trang</span>
            <select value={filters.size} onChange={(event) => navigate({ size: event.target.value, page: "1" })}>
              {ORDER_PAGE_SIZES.map((size) => <option key={size} value={size}>{size}</option>)}
            </select>
          </label>
        </div>
        <button type="button" onClick={() => navigate({ page: String(Math.min(totalPages, page + 1)), size: String(filters.size) })} disabled={page >= totalPages}>Trang sau <ChevronRight size={16} aria-hidden="true" /></button>
      </nav>
    </section>
  );
}

function FilterTotals({ totals }: { totals: OrderTotals }) {
  return (
    <dl className={styles.totals} data-testid="orders-totals">
      <div><dt>Hoa hồng thực tế</dt><dd>{formatMoney(totals.actual_commission)}</dd></div>
      <div><dt>GMV thực tế</dt><dd>{formatMoney(totals.actual_gmv)}</dd></div>
      <div><dt>SL bán</dt><dd>{integer.format(totals.units_sold)}</dd></div>
      <div data-tone={totals.ineligible_lines ? "warning" : undefined}><dt>Không đủ điều kiện</dt><dd>{integer.format(totals.ineligible_lines)} đơn</dd></div>
    </dl>
  );
}

type CopyResult = { tone: "success" | "danger"; message: string; fallback?: string };

function CopyOrderIds({ scope, empty }: { scope: Parameters<typeof loadOrderIds>[0]; empty: boolean }) {
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<CopyResult | null>(null);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function copy(button: HTMLButtonElement) {
    if (empty || busy) return;
    setBusy(true);
    // Cleared first so copying the same list again is announced again.
    setResult(null);
    try {
      const { ids, total, limit } = await loadOrderIds(scope);
      // The filter changed while the list loaded: copy nothing for a scope no longer on screen.
      if (!mounted.current) return;
      if (!ids.length) {
        setResult({ tone: "danger", message: "Các dòng trong bộ lọc chưa có mã đơn để sao chép." });
        return;
      }
      const text = ids.join("\n");
      const cap = total > ids.length ? ` Bộ lọc có ${integer.format(total)} mã, danh sách dừng ở ${integer.format(limit)} mã mới nhất.` : "";
      setResult(await copyText(text, button)
        ? { tone: "success", message: `Đã sao chép ${integer.format(ids.length)} mã đơn, mỗi mã một dòng.${cap}` }
        : { tone: "danger", message: `Không tự sao chép được. Hãy chọn danh sách dưới đây rồi sao chép.${cap}`, fallback: text });
    } catch (reason) {
      setResult({ tone: "danger", message: errorMessage(reason, "Không tải được mã đơn để sao chép.") });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      {/* Same as the empty export: aria-disabled keeps it focusable so the reason can be heard. */}
      <button
        className={styles.secondaryAction}
        type="button"
        aria-disabled={empty ? "true" : undefined}
        aria-describedby={empty ? "orders-copy-reason" : undefined}
        aria-busy={busy || undefined}
        onClick={(event) => void copy(event.currentTarget)}
      >
        <Copy size={16} aria-hidden="true" />
        Sao chép mã đơn
      </button>
      {empty ? <small className={styles.exportReason} id="orders-copy-reason">Không có đơn trong bộ lọc để sao chép mã.</small> : null}
      <span className={styles.copyStatus} role="status" data-tone={result?.tone}>{result?.message ?? ""}</span>
      {result?.fallback ? (
        <textarea
          className={styles.copyFallback}
          readOnly
          rows={Math.min(result.fallback.split("\n").length, 6)}
          value={result.fallback}
          aria-label="Mã đơn để tự sao chép"
          onFocus={(event) => event.currentTarget.select()}
        />
      ) : null}
    </>
  );
}

function OrderDetails({ row, index }: { row: OrderRow; index: number }) {
  return (
    <details className={`${styles.details} order-detail`}>
      {/* The code is already on the card or in its column; a screen reader still hears which order this opens. */}
      <summary>Chi tiết<span className="sr-only"> {row.order_id ?? row.sku_id ?? index + 1}</span></summary>
      <span>Mã sản phẩm: {row.product_id ?? "—"}</span>
      <span>Cửa hàng: {row.shop_name ?? "—"} ({row.shop_id ?? "—"})</span>
      <span>Nội dung: {row.content_type ?? "—"} / {row.content_id ?? "—"}</span>
      <span>Loại đơn: {orderTypeLabel(row.order_type)}</span>
      <span>Loại hoa hồng: {commissionTypeLabel(row.commission_type)}</span>
      <span>Ngày quyết toán: {formatDateTime(row.settlement_date)}</span>
      <span>Hoa hồng thực tế (sau khi trừ không đủ điều kiện): {formatMoney(row.actual_commission)}</span>
      <span>Đã nhận: {formatMoney(row.final_received)}</span>
      <OrderVersions businessKey={row.business_key} />
    </details>
  );
}

function OrderVersions({ businessKey }: { businessKey: string }) {
  const [rows, setRows] = useState<OrderVersionRow[] | null>(null);
  const [error, setError] = useState("");
  async function load() {
    if (rows || error) return;
    try {
      setRows((await loadOrderVersions(businessKey)).items);
    } catch (reason) {
      setError(errorMessage(reason, "Không tải được lịch sử phiên bản."));
    }
  }
  return (
    <details className={`${styles.history} order-history`} onToggle={(event) => { if (event.currentTarget.open) void load(); }}>
      <summary>Lịch sử phiên bản</summary>
      {error ? <span role="alert">{error}</span> : null}
      {!rows && !error ? <span>Đang tải…</span> : null}
      {rows?.map((row) => <span key={row.version}>Bản {integer.format(row.version)}{row.is_current ? " (đang dùng)" : ""} · {statusLabel(row.status)} · GMV {formatMoney(row.gmv)} · Hoa hồng {formatMoney(row.estimated_commission)} · từ {row.filename ?? "—"} lúc {formatDateTime(row.recorded_at)}</span>)}
      {rows?.length === 0 ? <span>Chưa có lịch sử phiên bản.</span> : null}
    </details>
  );
}
