"use client";

import { Bookmark, ChevronDown, Save, Trash2 } from "lucide-react";
import { Popover } from "radix-ui";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { createSavedView, deleteSavedView, loadSavedViews, type SavedReportView, type SavedViewRoute, updateSavedView } from "@/lib/api";
import { ConfirmDialog } from "@/components/ui";
import { errorMessage } from "@/lib/format";
import styles from "./saved-views.module.css";

const ARRAY_FILTERS = new Set(["account", "status", "product_id", "shop_id"]);
const NUMBER_FILTERS = new Set(["size", "top"]);
const COMMON_FILTERS = ["account", "status", "start", "end", "month"];

export function SavedViews({ route }: { route: SavedViewRoute }) {
  const pathname = usePathname();
  const router = useRouter();
  const searchParams = useSearchParams();
  const [views, setViews] = useState<SavedReportView[]>([]);
  const [selected, setSelected] = useState("");
  const [name, setName] = useState("");
  const [makeDefault, setMakeDefault] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [open, setOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [confirmingRemove, setConfirmingRemove] = useState(false);
  // What the last overwrite or deletion replaced, one press away from coming back.
  const [back, setBack] = useState<{ view: SavedReportView; removed: boolean } | null>(null);
  const current = views.find((view) => String(view.id) === selected);
  const currentFilters = captureFilters(searchParams, route);
  // The default view is preselected, not applied: only call the page by a view's name when it shows that view.
  const showing = current && sameFilters(current.filters, currentFilters) ? current : undefined;

  useEffect(() => {
    let active = true;
    loadSavedViews(route).then((response) => {
      if (!active) return;
      setViews(response.items);
      const preferred = response.items.find((item) => item.is_default);
      if (preferred) setSelected(String(preferred.id));
    }).catch((reason) => {
      if (active) setError(errorMessage(reason, "Không thể tải chế độ xem."));
    });
    return () => { active = false; };
  }, [route]);

  function apply(view: SavedReportView | undefined) {
    if (!view) return;
    const params = new URLSearchParams();
    for (const [key, raw] of Object.entries(view.filters)) {
      if (key === "schema") continue;
      const values = Array.isArray(raw) ? raw : [raw];
      for (const value of values) params.append(key, String(value));
    }
    router.push(`${pathname}${params.size ? `?${params.toString()}` : ""}`);
  }

  async function saveNew() {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError("");
    try {
      const created = await createSavedView({ route, name: name.trim(), filters: currentFilters, is_default: makeDefault });
      setViews((items) => [created, ...items.map((item) => makeDefault ? { ...item, is_default: false } : item)]);
      setSelected(String(created.id));
      setMessage(`Đã lưu chế độ xem "${created.name}".`);
      setName("");
      setMakeDefault(false);
      setBack(null);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể lưu chế độ xem."));
    } finally {
      setBusy(false);
    }
  }

  async function overwrite() {
    if (!current || busy) return;
    setBusy(true);
    setError("");
    try {
      const updated = await updateSavedView(current.id, { filters: currentFilters });
      setViews((items) => items.map((item) => item.id === updated.id ? updated : item));
      setMessage(`Đã cập nhật "${updated.name}" theo bộ lọc đang xem.`);
      setBack({ view: current, removed: false });
    } catch (reason) {
      setError(errorMessage(reason, "Không thể cập nhật chế độ xem."));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!current) return;
    setBusy(true);
    setError("");
    try {
      await deleteSavedView(current.id);
      setMessage(`Đã xóa chế độ xem "${current.name}".`);
      setViews((items) => items.filter((item) => item.id !== current.id));
      setSelected("");
      setBack({ view: current, removed: true });
      setOpen(true);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể xóa chế độ xem."));
    } finally {
      setBusy(false);
      setConfirmingRemove(false);
      setOpen(true);
    }
  }

  async function undo() {
    if (!back || busy) return;
    const { view, removed } = back;
    setBusy(true);
    setError("");
    try {
      const restored = removed
        ? await createSavedView({ route, name: view.name, filters: view.filters, is_default: view.is_default })
        : await updateSavedView(view.id, { filters: view.filters });
      setViews((items) => [restored, ...items.filter((item) => item.id !== restored.id).map((item) => restored.is_default ? { ...item, is_default: false } : item)]);
      setSelected(String(restored.id));
      setMessage(removed ? `Đã đưa lại chế độ xem "${restored.name}".` : `Đã trả "${restored.name}" về bộ lọc cũ.`);
      setBack(null);
    } catch (reason) {
      setError(errorMessage(reason, "Không thể hoàn tác."));
    } finally {
      setBusy(false);
    }
  }

  // A button in the scope bar, not a card of its own: the numbers come first and the views stay one tap away.
  return (
    <>
      <Popover.Root open={open} onOpenChange={setOpen}>
        <Popover.Trigger type="button" className={styles.trigger}>
          <Bookmark size={17} aria-hidden="true" />
          <span>{showing?.name ?? "Chế độ xem"}</span>
          <ChevronDown size={16} aria-hidden="true" />
        </Popover.Trigger>
        <Popover.Portal>
          <Popover.Content className={styles.popover} data-motion="pop" aria-label="Chế độ xem đã lưu" aria-busy={busy} align="end" sideOffset={6} collisionPadding={12}>
            <div className={styles.picker}><label htmlFor={`saved-view-${route}`}>Chế độ xem đã lưu</label><select id={`saved-view-${route}`} value={selected} onChange={(event) => setSelected(event.target.value)}><option value="">Chọn…</option>{views.map((view) => <option key={view.id} value={view.id}>{view.is_default ? "★ " : ""}{view.name}</option>)}</select><button type="button" onClick={() => apply(current)} disabled={!current || busy}>Áp dụng</button></div>
            {current ? <div className={styles.row}><button type="button" onClick={() => void overwrite()} disabled={busy}>Ghi đè</button><button type="button" onClick={() => { setOpen(false); setConfirmingRemove(true); }} disabled={busy} aria-label="Xóa chế độ xem"><Trash2 size={16} aria-hidden="true" />Xóa</button></div> : null}
            <form className={styles.create} onSubmit={(event) => { event.preventDefault(); event.stopPropagation(); void saveNew(); }}>
              <input aria-label="Tên chế độ xem mới" value={name} onChange={(event) => setName(event.target.value)} maxLength={64} placeholder="Lưu phạm vi hiện tại…" />
              <label><input type="checkbox" checked={makeDefault} onChange={(event) => setMakeDefault(event.target.checked)} />Mặc định</label>
              <button className="primary" type="submit" disabled={!name.trim() || busy}><Save size={16} aria-hidden="true" />Lưu mới</button>
            </form>
            {error ? <p className="filter-error" role="alert">{error}</p> : null}
            <p className={styles.status} role="status">{error ? "" : message}</p>
            {back ? <div className={styles.row}><button type="button" onClick={() => void undo()} disabled={busy}>Hoàn tác</button></div> : null}
          </Popover.Content>
        </Popover.Portal>
      </Popover.Root>
      {error && !open ? <p className="filter-error" role="alert">{error}</p> : null}
      <ConfirmDialog
        open={confirmingRemove}
        title={`Xóa chế độ xem "${current?.name ?? ""}"?`}
        confirmLabel="Xóa chế độ xem"
        busy={busy}
        onCancel={() => { setConfirmingRemove(false); setOpen(true); }}
        onConfirm={() => void remove()}
      >
        <p>Bộ lọc đã lưu này sẽ bị xóa. Dữ liệu báo cáo không bị ảnh hưởng.</p>
      </ConfirmDialog>
    </>
  );
}

function sameFilters(saved: Record<string, unknown>, shown: Record<string, unknown>) {
  const text = (filters: Record<string, unknown>) => JSON.stringify(Object.keys(filters).sort().map((key) => [key, filters[key]]));
  return text(saved) === text(shown);
}

function captureFilters(params: URLSearchParams, route: SavedViewRoute): Record<string, unknown> {
  const output: Record<string, unknown> = { schema: 1 };
  const allowed = new Set([...COMMON_FILTERS, ...(route === "orders" ? ["search", "sort", "direction", "size", "product_id", "shop_id"] : route === "analytics" ? ["group_by", "top"] : [])]);
  const keys = new Set(Array.from(params.keys()).filter((key) => allowed.has(key)));
  for (const key of keys) {
    if (ARRAY_FILTERS.has(key)) output[key] = params.getAll(key);
    else {
      const value = params.get(key);
      if (value == null || value === "") continue;
      output[key] = NUMBER_FILTERS.has(key) ? Number(value) : value;
    }
  }
  return output;
}
