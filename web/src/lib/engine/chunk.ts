// Chunk codec, schema 1 (docs/FIRESTORE-ARCHITECTURE.md, "Sizes and caps" and "Compaction").
//
// A chunk document holds `payload`, a JSON string of columnar arrays (one array per column in ORDER_COLUMNS;
// Firestore forbids arrays of arrays, a string sidesteps that). Only the parsed columns the reports read are
// stored, never `_raw`. A snapshot chunk adds a `seen` column, one list of indexes per row into a per-chunk
// `batches` table of original source batch ids, so every chunk decodes on its own, and a `pos` column of the same shape
// (the row's index inside each of those files, which puts a batch's rows back in file order). Rows are appended until the
// payload (UTF-8 bytes, `batches` table included) would pass CHUNK_PAYLOAD_CAP, so long names cannot approach 1 MiB.
// The encoder refuses rows that do not fit the column types (a NaN or Infinity would silently become null in JSON;
// -0 is written as 0) and the decoder checks every value, so a damaged or hand-edited payload never reaches the fold.
import { ORDER_COLUMNS, type OrderRow, type SnapshotRow } from "./fold.ts";
import { nextTask } from "./parser.ts";

export const CHUNK_SCHEMA = 1;
export const CHUNK_PAYLOAD_CAP = 400_000;

/** The codec's part of a chunk document; the cloud layer adds batchId, attemptId and index. */
export interface ChunkData {
  schema: number;
  rowCount: number;
  payload: string;
}

export type ChunkRow = OrderRow & { seen?: string[]; pos?: number[] };

// What each column may hold: text, text or null, a finite number, a finite number or null.
const KIND: Record<(typeof ORDER_COLUMNS)[number], "text" | "text?" | "number" | "number?"> = {
  business_key: "text", h: "text", order_id: "text?", sku_id: "text?", product_id: "text?", product_name: "text?",
  shop_id: "text?", shop_name: "text?", content_type: "text?", content_id: "text?", order_type: "text?",
  commission_type: "text?", currency: "text?", status: "text", order_date: "text?", settlement_date: "text?",
  gmv: "number", units_sold: "number", units_refunded: "number", estimated_commission: "number", final_received: "number?",
};

const CHECK: Record<(typeof KIND)[keyof typeof KIND], (value: unknown) => boolean> = {
  text: (value) => typeof value === "string",
  "text?": (value) => value === null || typeof value === "string",
  number: (value) => Number.isFinite(value),
  "number?": (value) => value === null || Number.isFinite(value),
};

// JSON.stringify escapes lone surrogates, so any surrogate left in its output is half of a valid pair.
function utf8Length(text: string): number {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const unit = text.charCodeAt(i);
    if (unit < 0x80) bytes += 1;
    else if (unit < 0x800) bytes += 2;
    else if (unit >= 0xd800 && unit < 0xdc00) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

const wrapper = (columns: readonly string[], snapshot: boolean) =>
  `{${columns.map((name) => `${JSON.stringify(name)}:[]`).join(",")}${snapshot ? ',"batches":[]' : ""}}`;

function encodeChunk(rows: readonly ChunkRow[], snapshot: boolean): ChunkData {
  const columns: string[][] = ORDER_COLUMNS.map(() => []);
  const seen: string[] = [];
  const pos: string[] = [];
  const table: string[] = [];
  const index = new Map<string, number>();
  for (const row of rows) {
    ORDER_COLUMNS.forEach((name, i) => columns[i].push(JSON.stringify(row[name])));
    if (snapshot) {
      pos.push(JSON.stringify(row.pos));
      seen.push(
        JSON.stringify(
          row.seen!.map((id) => {
            let slot = index.get(id);
            if (slot === undefined) {
              slot = table.length;
              index.set(id, slot);
              table.push(JSON.stringify(id));
            }
            return slot;
          }),
        ),
      );
    }
  }
  const parts = ORDER_COLUMNS.map((name, i) => `${JSON.stringify(name)}:[${columns[i].join(",")}]`);
  if (snapshot) parts.push(`"seen":[${seen.join(",")}]`, `"pos":[${pos.join(",")}]`, `"batches":[${table.join(",")}]`);
  return { schema: CHUNK_SCHEMA, rowCount: rows.length, payload: `{${parts.join(",")}}` };
}

function* encode(rows: readonly (OrderRow | SnapshotRow)[], cap: number): Generator<ChunkData> {
  const snapshot = rows.some((row) => "seen" in row);
  if (snapshot && !rows.every((row) => "seen" in row)) throw new TypeError("a chunk holds either snapshot rows or plain rows");
  const arrays = ORDER_COLUMNS.length + (snapshot ? 2 : 0);
  const fixed = utf8Length(wrapper([...ORDER_COLUMNS, ...(snapshot ? ["seen", "pos"] : [])], snapshot));
  let start = 0;
  // Running size is exact: each value costs its bytes plus a comma per array, each batches entry its bytes plus a
  // comma; the first row and the first entry pay no separator, which the subtraction below takes back.
  let raw = fixed;
  let slots = new Map<string, number>();
  const flush = (end: number) => {
    const chunk = encodeChunk(rows.slice(start, end), snapshot);
    if (utf8Length(chunk.payload) > cap) throw new Error("internal error: chunk payload size accounting drifted");
    start = end;
    raw = fixed;
    slots = new Map();
    return chunk;
  };
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at] as ChunkRow;
    for (;;) {
      let cost = arrays;
      for (const name of ORDER_COLUMNS) {
        if (!CHECK[KIND[name]](row[name])) throw new TypeError(`row ${at}: column ${name} cannot hold ${String(row[name])}`);
        cost += utf8Length(JSON.stringify(row[name]));
      }
      const fresh = new Map<string, number>();
      if (snapshot) {
        if (!Array.isArray(row.seen) || row.seen.some((id) => typeof id !== "string") || new Set(row.seen).size !== row.seen.length) {
          throw new TypeError(`row ${at}: column seen must list each batch id once`);
        }
        if (!Array.isArray(row.pos) || row.pos.length !== row.seen.length || row.pos.some((p) => !Number.isInteger(p) || p < 0)) {
          throw new TypeError(`row ${at}: column pos must hold one file index per seen batch`);
        }
        cost += utf8Length(JSON.stringify(row.pos));
        for (const id of row.seen!) {
          if (!slots.has(id) && !fresh.has(id)) {
            fresh.set(id, slots.size + fresh.size);
            cost += utf8Length(JSON.stringify(id)) + 1;
          }
        }
        cost += utf8Length(JSON.stringify(row.seen!.map((id) => slots.get(id) ?? fresh.get(id))));
      }
      const size = raw + cost - arrays - (slots.size + fresh.size ? 1 : 0);
      if (size <= cap) {
        raw += cost;
        for (const [id, slot] of fresh) slots.set(id, slot);
        break;
      }
      if (at === start) throw new RangeError(`a single row needs ${size} bytes, over the ${cap} byte chunk cap`);
      yield flush(at);
    }
  }
  if (rows.length) yield flush(rows.length);
}

/** Splits rows into chunks whose payload stays within `cap` UTF-8 bytes. Rows keep their order. */
export const encodeChunks = (rows: readonly (OrderRow | SnapshotRow)[], cap = CHUNK_PAYLOAD_CAP): ChunkData[] => [...encode(rows, cap)];

/**
 * The chunks of `encodeChunks`, stopping after each to let the page paint and answer. Not in a worker: on a slow phone the
 * copy of 20,000 rows alone holds the page longer than any one chunk does.
 */
export async function encodeInSlices(rows: readonly (OrderRow | SnapshotRow)[]): Promise<ChunkData[]> {
  const chunks: ChunkData[] = [];
  for (const chunk of encode(rows, CHUNK_PAYLOAD_CAP)) {
    chunks.push(chunk);
    await nextTask();
  }
  return chunks;
}

/** Decodes one chunk; refuses a newer schema and a payload whose row count disagrees with the document. */
export function decodeChunk(chunk: ChunkData): ChunkRow[] {
  if (!Number.isInteger(chunk.schema) || chunk.schema < 1) throw new Error(`invalid chunk schema ${chunk.schema}`);
  if (chunk.schema > CHUNK_SCHEMA) throw new Error(`chunk schema ${chunk.schema} is newer than this app understands: update the app`);
  const payload = JSON.parse(chunk.payload) as Record<string, unknown[]> | null;
  const corrupt = (column: string, why: string) => new Error(`chunk corrupt: column ${column} ${why}`);
  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) throw corrupt("payload", "is not an object");
  const columns = ORDER_COLUMNS.map((name) => {
    const values = payload[name];
    if (!Array.isArray(values) || values.length !== chunk.rowCount) throw corrupt(name, `does not hold ${chunk.rowCount} rows`);
    const fits = CHECK[KIND[name]];
    const bad = values.findIndex((value) => !fits(value));
    if (bad >= 0) throw corrupt(name, `has an invalid value at row ${bad}`);
    return values;
  });
  const seen = payload.seen as unknown[] | undefined;
  const table = payload.batches as unknown[] | undefined;
  const pos = payload.pos as unknown[] | undefined;
  if (seen !== undefined || table !== undefined || pos !== undefined) {
    if (!Array.isArray(table) || table.some((id) => typeof id !== "string")) throw corrupt("batches", "is not a list of batch ids");
    if (!Array.isArray(seen) || seen.length !== chunk.rowCount) throw corrupt("seen", `does not hold ${chunk.rowCount} rows`);
    seen.forEach((slots, at) => {
      const ok = Array.isArray(slots) && new Set(slots).size === slots.length &&
        slots.every((slot) => Number.isInteger(slot) && slot >= 0 && slot < table.length);
      if (!ok) throw corrupt("seen", `has an invalid or repeated batch slot at row ${at}`);
    });
    if (!Array.isArray(pos) || pos.length !== chunk.rowCount) throw corrupt("pos", `does not hold ${chunk.rowCount} rows`);
    pos.forEach((list, at) => {
      const ok = Array.isArray(list) && list.length === (seen[at] as unknown[]).length && list.every((p) => Number.isInteger(p) && p >= 0);
      if (!ok) throw corrupt("pos", `does not hold one file index per batch at row ${at}`);
    });
  }
  const [bk, h, oid, sku, pid, pname, sid, sname, ctype, cid, otype, comm, cur, status, odate, sdate, gmv, sold, refunded, est, final] =
    columns as never[][];
  return Array.from({ length: chunk.rowCount }, (_, at) => {
    // A literal in ORDER_COLUMNS order: every row gets the same shape without a list of entries per row.
    const row: ChunkRow = {
      business_key: bk[at], h: h[at], order_id: oid[at], sku_id: sku[at], product_id: pid[at], product_name: pname[at],
      shop_id: sid[at], shop_name: sname[at], content_type: ctype[at], content_id: cid[at], order_type: otype[at],
      commission_type: comm[at], currency: cur[at], status: status[at], order_date: odate[at], settlement_date: sdate[at],
      gmv: gmv[at], units_sold: sold[at], units_refunded: refunded[at], estimated_commission: est[at], final_received: final[at],
    };
    if (seen) {
      row.seen = (seen[at] as number[]).map((slot) => table![slot] as string);
      row.pos = pos![at] as number[];
    }
    return row;
  });
}
