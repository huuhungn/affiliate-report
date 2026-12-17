// Chunk codec, schema 1 (docs/FIRESTORE-ARCHITECTURE.md, "Sizes and caps" and "Compaction").
//
// A chunk document holds `payload`, a JSON string of columnar arrays (one array per column in ORDER_COLUMNS;
// Firestore forbids arrays of arrays, a string sidesteps that). Only the parsed columns the reports read are
// stored, never `_raw`. A snapshot chunk adds a `seen` column, one list of indexes per row into a per-chunk
// `batches` table of original source batch ids, so every chunk decodes on its own. Rows are appended until the
// payload (UTF-8 bytes, `batches` table included) would pass CHUNK_PAYLOAD_CAP, so long names cannot approach 1 MiB.
import { ORDER_COLUMNS, type OrderRow, type SnapshotRow } from "./fold.ts";

export const CHUNK_SCHEMA = 1;
export const CHUNK_PAYLOAD_CAP = 400_000;

/** The codec's part of a chunk document; the cloud layer adds batchId, attemptId and index. */
export interface ChunkData {
  schema: number;
  rowCount: number;
  payload: string;
}

export type ChunkRow = OrderRow & { seen?: string[] };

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
  const table: string[] = [];
  const index = new Map<string, number>();
  for (const row of rows) {
    ORDER_COLUMNS.forEach((name, i) => columns[i].push(JSON.stringify(row[name])));
    if (snapshot) {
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
  if (snapshot) parts.push(`"seen":[${seen.join(",")}]`, `"batches":[${table.join(",")}]`);
  return { schema: CHUNK_SCHEMA, rowCount: rows.length, payload: `{${parts.join(",")}}` };
}

/** Splits rows into chunks whose payload stays within `cap` UTF-8 bytes. Rows keep their order. */
export function encodeChunks(rows: readonly (OrderRow | SnapshotRow)[], cap = CHUNK_PAYLOAD_CAP): ChunkData[] {
  const snapshot = rows.some((row) => "seen" in row);
  if (snapshot && !rows.every((row) => "seen" in row)) throw new TypeError("a chunk holds either snapshot rows or plain rows");
  const arrays = ORDER_COLUMNS.length + (snapshot ? 1 : 0);
  const fixed = utf8Length(wrapper([...ORDER_COLUMNS, ...(snapshot ? ["seen"] : [])], snapshot));
  const chunks: ChunkData[] = [];
  let start = 0;
  // Running size is exact: each value costs its bytes plus a comma per array, each batches entry its bytes plus a
  // comma; the first row and the first entry pay no separator, which the subtraction below takes back.
  let raw = fixed;
  let slots = new Map<string, number>();
  const flush = (end: number) => {
    const chunk = encodeChunk(rows.slice(start, end), snapshot);
    if (utf8Length(chunk.payload) > cap) throw new Error("internal error: chunk payload size accounting drifted");
    chunks.push(chunk);
    start = end;
    raw = fixed;
    slots = new Map();
  };
  for (let at = 0; at < rows.length; at++) {
    const row = rows[at] as ChunkRow;
    for (;;) {
      let cost = arrays;
      for (const name of ORDER_COLUMNS) cost += utf8Length(JSON.stringify(row[name]));
      const fresh = new Map<string, number>();
      if (snapshot) {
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
      flush(at);
    }
  }
  if (rows.length) flush(rows.length);
  return chunks;
}

/** Decodes one chunk; refuses a newer schema and a payload whose row count disagrees with the document. */
export function decodeChunk(chunk: ChunkData): ChunkRow[] {
  if (!Number.isInteger(chunk.schema) || chunk.schema < 1) throw new Error(`invalid chunk schema ${chunk.schema}`);
  if (chunk.schema > CHUNK_SCHEMA) throw new Error(`chunk schema ${chunk.schema} is newer than this app understands: update the app`);
  const payload = JSON.parse(chunk.payload) as Record<string, unknown[]>;
  const columns = ORDER_COLUMNS.map((name) => {
    const values = payload[name];
    if (!Array.isArray(values) || values.length !== chunk.rowCount) {
      throw new Error(`chunk column ${name} does not hold ${chunk.rowCount} rows`);
    }
    return values;
  });
  const seen = payload.seen as number[][] | undefined;
  const table = payload.batches as string[] | undefined;
  if (seen && (!table || seen.length !== chunk.rowCount)) throw new Error("snapshot chunk without a matching batches table");
  return Array.from({ length: chunk.rowCount }, (_, at) => {
    const row = Object.fromEntries(ORDER_COLUMNS.map((name, i) => [name, columns[i][at]])) as unknown as ChunkRow;
    if (seen) row.seen = seen[at].map((slot) => table![slot]);
    return row;
  });
}
