// The fold: what Python computes from SQLite after importing the same files in order, computed from committed
// batches alone (see docs/FIRESTORE-ARCHITECTURE.md, "Undo semantics" and "Compaction").
//
// Semantics, pinned against affiliate_report/db.py `import_rows` by the oracle (fold.test.mjs):
// - Batches are replayed oldest first, sorted by (order, batch id). `order` is the batch's importedAt; equal
//   orders break ties by batch id (plain string comparison), so the result never depends on the input order.
// - A key's versions are the runs of equal `h` (= normalized_hash) over its occurrences in that replay. A row whose
//   `h` equals the key's latest version is "unchanged" and creates nothing; any other row is a new version, "inserted"
//   for the first one and "updated" after that. The last version of a key is the current one.
// - Version numbers are dense ordinals 1..n. Python keeps gaps after an undo; the fold has none, because undo
//   (D1, "newest remaining file wins") means folding the remaining batches again, as if replaying their files.
//   Hence `lines_with_undone_predecessor` is always 0.
// - A compacted batch carries no rows (`rows` undefined): its rows live in `snapshot`, one row per distinct
//   (key, h) with `seen` listing every original batch that carried it. The fold expands those back into
//   occurrences ordered by each source batch's `order`, which reproduces the uncompacted fold exactly. The one
//   thing a snapshot cannot keep is a duplicate key inside one file, so such a batch reports one occurrence
//   fewer in `unchanged_lines` after compaction (the manifest Entry keeps the import-time stats).
import type { ImportRow } from "./parser.ts";

/** The columns the reports need, as stored in chunks. `h` is Python's normalized_hash; the account is the key's first part. */
export interface OrderRow {
  business_key: string;
  h: string;
  order_id: string | null;
  sku_id: string | null;
  product_id: string | null;
  product_name: string | null;
  shop_id: string | null;
  shop_name: string | null;
  content_type: string | null;
  content_id: string | null;
  order_type: string | null;
  commission_type: string | null;
  currency: string | null;
  status: string;
  order_date: string | null;
  settlement_date: string | null;
  gmv: number;
  units_sold: number;
  units_refunded: number;
  estimated_commission: number;
  final_received: number | null;
}

/** A compaction snapshot row: `seen` holds the original source batch ids, oldest first. Never a snapshot id. */
export type SnapshotRow = OrderRow & { seen: string[] };

/** Column names in payload order; the chunk codec encodes exactly these (and `seen`). */
export const ORDER_COLUMNS = [
  "business_key", "h", "order_id", "sku_id", "product_id", "product_name", "shop_id", "shop_name", "content_type",
  "content_id", "order_type", "commission_type", "currency", "status", "order_date", "settlement_date", "gmv",
  "units_sold", "units_refunded", "estimated_commission", "final_received",
] as const satisfies readonly (keyof OrderRow)[];

const text = (value: unknown) => (value ?? null) as string | null;
const count = (value: unknown) => (value ?? 0) as number;

/** An accepted parser row as stored; mirrors the `order_line_versions` insert in db.py `import_rows`. */
export function toOrderRow(row: ImportRow): OrderRow {
  if (row._rejected) throw new TypeError("a rejected row has no order line");
  return {
    business_key: row.business_key as string,
    h: row.normalized_hash as string,
    order_id: text(row["ID đơn hàng"]),
    sku_id: text(row["ID SKU"]),
    product_id: text(row.product_id),
    product_name: text(row["Tên sản phẩm"]),
    shop_id: text(row.shop_id),
    shop_name: text(row.shop_name),
    content_type: text(row.content_type),
    content_id: text(row.content_id),
    order_type: text(row.order_type),
    commission_type: text(row.commission_type),
    currency: text(row.currency),
    status: (row.status ?? "unknown") as string,
    order_date: text(row["Ngày đặt hàng"]),
    settlement_date: text(row["Ngày quyết toán hoa hồng"]),
    gmv: count(row.gmv),
    units_sold: count(row.units_sold),
    units_refunded: count(row.units_refunded),
    estimated_commission: count(row.estimated_commission),
    final_received: (row.final_received ?? null) as number | null,
  };
}

/** `rows` undefined marks a compacted batch: only its id and order are kept, its rows are in the snapshot. */
export interface FoldBatch {
  id: string;
  order: number;
  rows?: readonly OrderRow[];
}

export interface FoldInput {
  batches: readonly FoldBatch[];
  snapshot?: readonly SnapshotRow[];
}

export interface Version {
  version: number;
  isCurrent: boolean;
  /** The batch whose file first carried this version. */
  batchId: string;
  row: OrderRow;
}

export interface Money {
  actual_commission: number;
  actual_gmv: number;
  gross_gmv: number;
  initial_commission: number;
  final_received: number;
}

/** What one import changed; the shape of imports.py `import_changes` (batch identity fields left to the manifest). */
export interface ImportChange {
  inserted: { lines: number } & Money;
  updated: { lines: number; delta: Money };
  status_transitions: { from: string; to: string; lines: number }[];
  unchanged_lines: number;
  still_current_lines: number;
  superseded_lines: number;
  lines_with_undone_predecessor: 0;
}

export interface FoldResult {
  /** One row per key, in order of first appearance in the replay. */
  current: OrderRow[];
  /** Per key, versions oldest first. */
  history: Map<string, Version[]>;
  /** Per batch id, including compacted batches. */
  changes: Map<string, ImportChange>;
}

export const byOrder = (a: { order: number; id: string }, b: { order: number; id: string }) =>
  a.order - b.order || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The rows each batch carries, oldest batch first; snapshot rows are spread back over their source batches. */
export function expandBatches(input: FoldInput): { id: string; order: number; rows: readonly OrderRow[] }[] {
  const known = new Map<string, { id: string; order: number; rows: OrderRow[] }>();
  for (const batch of input.batches) {
    if (known.has(batch.id)) throw new Error(`duplicate batch id ${batch.id}`);
    known.set(batch.id, { id: batch.id, order: batch.order, rows: batch.rows ? batch.rows.slice() : [] });
  }
  const compacted = new Set(input.batches.filter((batch) => !batch.rows).map((batch) => batch.id));
  for (const { seen, ...row } of input.snapshot ?? []) {
    for (const id of seen) {
      const target = known.get(id);
      if (!target) throw new Error(`snapshot row names unknown batch ${id}`);
      if (!compacted.has(id)) throw new Error(`batch ${id} has rows and is also named by a snapshot`);
      target.rows.push(row);
    }
  }
  return [...known.values()].sort(byOrder);
}

const ZERO: Money = { actual_commission: 0, actual_gmv: 0, gross_gmv: 0, initial_commission: 0, final_received: 0 };

/** reports._summary's money keys: ineligible lines count in the gross figures only. */
function money(rows: readonly OrderRow[]): Money {
  const sum = { ...ZERO };
  for (const row of rows) {
    const live = row.status !== "ineligible";
    sum.gross_gmv += row.gmv;
    sum.initial_commission += row.estimated_commission;
    sum.final_received += row.final_received ?? 0;
    if (live) {
      sum.actual_gmv += row.gmv;
      sum.actual_commission += row.estimated_commission;
    }
  }
  return sum;
}

function importChange(introduced: readonly Version[], history: Map<string, Version[]>, unchanged: number): ImportChange {
  const inserted: OrderRow[] = [];
  const updated: OrderRow[] = [];
  const previous: OrderRow[] = [];
  let stillCurrent = 0;
  const moves = new Map<string, { from: string; to: string; lines: number }>();
  for (const version of introduced) {
    if (version.isCurrent) stillCurrent++;
    if (version.version === 1) {
      inserted.push(version.row);
      continue;
    }
    const before = history.get(version.row.business_key)![version.version - 2].row;
    updated.push(version.row);
    previous.push(before);
    if (before.status !== version.row.status) {
      const move = moves.get(`${before.status}\0${version.row.status}`);
      if (move) move.lines++;
      else moves.set(`${before.status}\0${version.row.status}`, { from: before.status, to: version.row.status, lines: 1 });
    }
  }
  const after = money(updated);
  const before = money(previous);
  return {
    inserted: { lines: inserted.length, ...money(inserted) },
    updated: {
      lines: updated.length,
      delta: Object.fromEntries(
        (Object.keys(ZERO) as (keyof Money)[]).map((key) => [key, after[key] - before[key]]),
      ) as unknown as Money,
    },
    status_transitions: [...moves.values()].sort(
      (a, b) => b.lines - a.lines || (a.from < b.from ? -1 : a.from > b.from ? 1 : 0) || (a.to < b.to ? -1 : a.to > b.to ? 1 : 0),
    ),
    unchanged_lines: unchanged,
    still_current_lines: stillCurrent,
    superseded_lines: introduced.length - stillCurrent,
    lines_with_undone_predecessor: 0,
  };
}

export function fold(input: FoldInput): FoldResult {
  const history = new Map<string, Version[]>();
  const introducedBy = new Map<string, Version[]>();
  const unchangedBy = new Map<string, number>();
  for (const batch of expandBatches(input)) {
    const introduced: Version[] = [];
    let unchanged = 0;
    for (const row of batch.rows) {
      const versions = history.get(row.business_key);
      const last = versions?.[versions.length - 1];
      if (last && last.row.h === row.h) {
        unchanged++;
        continue;
      }
      const version: Version = { version: (last?.version ?? 0) + 1, isCurrent: false, batchId: batch.id, row };
      if (versions) versions.push(version);
      else history.set(row.business_key, [version]);
      introduced.push(version);
    }
    introducedBy.set(batch.id, introduced);
    unchangedBy.set(batch.id, unchanged);
  }
  const current: OrderRow[] = [];
  for (const versions of history.values()) {
    const last = versions[versions.length - 1];
    last.isCurrent = true;
    current.push(last.row);
  }
  const changes = new Map<string, ImportChange>();
  for (const [id, introduced] of introducedBy) changes.set(id, importChange(introduced, history, unchangedBy.get(id)!));
  return { current, history, changes };
}
