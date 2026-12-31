// TypeScript port of the retired affiliate_report/parser.py. Its result for every fixture is frozen in golden.json.gz,
// and parser.test.mjs deep-equals this module against it.
//
// Representation choices (all pinned by the oracle):
// - Dates are naive local strings "YYYY-MM-DD HH:MM:SS", exactly Python's str(datetime). No Date object is
//   ever built from a parsed value, so the machine time zone cannot change a value or a hash.
// - Every cell is turned into the string pandas would produce for read_excel(dtype=str,
//   keep_default_na=False): see cellToString.
// - Integers are JS numbers. A value beyond 2^53 - 1 rejects its row (Python would keep the big int).
//
// Known limits against Python, none of them seen in TikTok exports:
// - Error cells (#DIV/0!) read as "" here and as NaN in Python's _raw. Normalized rows are equal, but an error
//   cell alone on the last row, or beyond the header width, still counts for Python: it keeps an extra
//   rejected row, or adds "Unnamed" columns and their warning. Here those cells vanish.
// - Strings holding "_xHHHH_" escapes differ, in t="s", t="inlineStr" and t="str" cells alike: read-excel-file
//   decodes them, openpyxl keeps them literal. A carriage return written as the character reference &#13; is
//   read as LF here and kept by openpyxl.
// - Duration formats ([h]:mm) and 1904-epoch time-only cells are not mirrored.
// - Numeric header cells are read as their text; pandas keeps them as numbers (they never match a header).
// - The oracle runs on the lock's pandas 3, not the Android pin (pandas 2.1.3); they agreed when checked by hand.
import { readSheet } from "read-excel-file/universal";

import { sha256Hex } from "./sha256.ts";

export const EXPECTED_HEADERS: readonly string[] = [
  "ID đơn hàng", "ID SKU", "Tên sản phẩm", "ID sản phẩm", "Giá", "Số món bán ra",
  "Số món đã hoàn tiền", "Tên cửa hàng", "Mã cửa hàng", "Đối tác liên kết", "Agency",
  "Đơn vị tiền tệ", "Loại đơn hàng", "Trạng thái quyết toán đơn hàng", "Gián tiếp",
  "Loại hoa hồng", "Loại nội dung", "Id nội dung", "Tiêu chuẩn", "Quảng cáo cửa hàng",
  "TikTok thưởng", "Đối tác thưởng", "Phần chia doanh thu", "GMV", "Cơ sở hoa hồng ước tính",
  "Hoa hồng tiêu chuẩn ước tính", "Hoa hồng Quảng cáo cửa hàng ước tính", "Thưởng ước tính",
  "Thưởng ước tính của đối tác liên kết", "IVA ước tính", "ISR ước tính", "Est. CedularTax",
  "PIT ước tính", "Ước tính phần chia doanh thu", "Cơ sở hoa hồng thực tế", "Hoa hồng tiêu chuẩn",
  "Hoa hồng Quảng cáo cửa hàng", "Thưởng", "Thưởng của đối tác liên kết", "Thuế - ISR",
  "Thuế - IVA", "cedular_tax", "Thuế - PIT", "Đã chia sẻ với đối tác",
  "Tổng số tiền nhận được cuối cùng", "Ngày đặt hàng", "Ngày quyết toán hoa hồng",
];

// TikTok renames columns over time; mapping to the canonical name keeps old and new row hashes equal.
export const HEADER_ALIASES: ReadonlyMap<string, string> = new Map([
  ["Ước tính thuế thu nhập cá nhân - do nhà sáng tạo chi trả (người bán nộp thay)", "PIT ước tính"],
  ["Ước tính thuế thu nhập cá nhân - do nhà sáng tạo chi trả (TikTok Shop nộp thay)", "ISR ước tính"],
  ["Ước tính VAT - do nhà sáng tạo chi trả (TikTok Shop nộp thay)", "IVA ước tính"],
  ["Thuế thu nhập cá nhân - do nhà sáng tạo chi trả (TikTok Shop nộp thay)", "Thuế - ISR"],
  ["VAT - do nhà sáng tạo chi trả (TikTok Shop nộp thay)", "Thuế - IVA"],
]);

// Tax columns feed no KPI: a missing one is read as empty instead of rejecting the whole file.
export const OPTIONAL_HEADERS: ReadonlySet<string> = new Set([
  "IVA ước tính", "ISR ước tính", "Est. CedularTax", "PIT ước tính",
  "Thuế - ISR", "Thuế - IVA", "cedular_tax", "Thuế - PIT",
]);

export const MAX_IMPORT_ROWS = 50_000;
// No Python equivalent: Python keeps big ints, JS numbers cannot, so the row is rejected instead.
const OVERSIZED_INTEGER = "Số nguyên vượt quá giới hạn xử lý";
// Exported with the other tables so the oracle pins them against parser.py.
export const ID_FIELDS: ReadonlySet<string> = new Set(["ID đơn hàng", "ID SKU", "ID sản phẩm", "Mã cửa hàng", "Id nội dung"]);
export const INT_FIELDS: ReadonlySet<string> = new Set([
  "Giá", "Số món bán ra", "Số món đã hoàn tiền", "Tiêu chuẩn", "Quảng cáo cửa hàng", "TikTok thưởng",
  "Đối tác thưởng", "Phần chia doanh thu", "GMV", "Cơ sở hoa hồng ước tính",
  "Hoa hồng tiêu chuẩn ước tính", "Hoa hồng Quảng cáo cửa hàng ước tính", "Thưởng ước tính",
  "Thưởng ước tính của đối tác liên kết", "IVA ước tính", "ISR ước tính", "Est. CedularTax",
  "PIT ước tính", "Ước tính phần chia doanh thu", "Cơ sở hoa hồng thực tế", "Hoa hồng tiêu chuẩn",
  "Hoa hồng Quảng cáo cửa hàng", "Thưởng", "Thưởng của đối tác liên kết", "Thuế - ISR",
  "Thuế - IVA", "cedular_tax", "Thuế - PIT", "Đã chia sẻ với đối tác",
  "Tổng số tiền nhận được cuối cùng",
]);
export const DATE_FIELDS: ReadonlySet<string> = new Set(["Ngày đặt hàng", "Ngày quyết toán hoa hồng"]);
export const COMMISSION_EST_FIELDS: readonly string[] = [
  "Hoa hồng tiêu chuẩn ước tính",
  "Hoa hồng Quảng cáo cửa hàng ước tính",
  "Thưởng ước tính",
  "Thưởng ước tính của đối tác liên kết",
  "Ước tính phần chia doanh thu",
];

export const STATUS_MAP: ReadonlyMap<string, string> = new Map([
  ["đã quyết toán", "settled"],
  ["da quyet toan", "settled"],
  ["settled", "settled"],
  ["không đủ điều kiện", "ineligible"],
  ["khong du dieu kien", "ineligible"],
  ["đã hủy", "ineligible"],
  ["da huy", "ineligible"],
  ["ineligible", "ineligible"],
  ["đang chờ", "pending"],
  ["dang cho", "pending"],
  ["pending", "pending"],
  ["chờ xử lý", "pending"],
  ["cho xu ly", "pending"],
  ["chờ thanh toán", "pending"],
  ["cho thanh toan", "pending"],
  ["awaiting payment", "pending"],
  ["awaitingpayment", "pending"],
]);

const FILENAME_PATTERN = /^(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}_)?affiliate_orders[^\n]*\.xlsx$/iu;
export const FILENAME_REJECT_MESSAGE =
  'Chỉ nhận tệp export TikTok dạng .xlsx có tên bắt đầu bằng "affiliate_orders" ' +
  "(vd. affiliate_orders_1234567890.xlsx).";

/** A value as it arrives from a spreadsheet row: pandas gives strings, or NaN for an error cell. */
export type RawValue = string | number | null | undefined;
export type RawRow = Record<string, RawValue>;
export type NormalizedRow = Record<string, string | number | null>;
/** A normalized row plus `_raw` and `_row_number`, or `{_row_number, _rejected}`; same flat shape as Python. */
export type ImportRow = Record<string, unknown>;

/** Python's ValueError: the only error normalizeRow and readXlsx turn into a rejected row or a file error. */
export class ValueError extends Error {
  constructor(message: string, options?: ErrorOptions) {
    super(message, options);
    this.name = "ValueError";
  }
}

// ---- Python string semantics ------------------------------------------------------------------

// str.strip(), \s and isspace() use Python's whitespace set: it adds \x1c-\x1f and \x85 to JS's and drops \ufeff.
const PY_SPACE = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
const STRIP = new RegExp(`^[${PY_SPACE}]+|[${PY_SPACE}]+$`, "g");

// Printable ASCII at both ends, as in most cells: nothing to strip.
const solid = (code: number) => code > 0x20 && code < 0x7f;

export function pyStrip(text: string): string {
  if (solid(text.charCodeAt(0)) && solid(text.charCodeAt(text.length - 1))) return text;
  return text.replace(STRIP, "");
}

const isDecimalDigit = (char: string) => (char >= "0" && char <= "9") || (char > "\x7f" && /^\p{Nd}$/u.test(char));

// int() and \d accept every Unicode decimal digit; each script's block is contiguous 0-9.
function decimalDigitValue(char: string): number {
  const code = char.codePointAt(0)!;
  if (code < 0x80) return code - 48;
  let start = code;
  while (start > 0 && isDecimalDigit(String.fromCodePoint(start - 1))) start--;
  return (code - start) % 10;
}

/** Python repr() of a float: shortest round-trip digits, exponent form outside 1e-4 <= |x| < 1e16. */
export function pyFloatRepr(value: number): string {
  if (Number.isNaN(value)) return "nan";
  if (!Number.isFinite(value)) return value < 0 ? "-inf" : "inf";
  if (value === 0) return Object.is(value, -0) ? "-0.0" : "0.0";
  const [mantissa, exponentText] = Math.abs(value).toExponential().split("e");
  const digits = mantissa.replace(".", "");
  const exponent = Number(exponentText);
  const sign = value < 0 ? "-" : "";
  if (exponent < -4 || exponent >= 16) {
    const rest = digits.length > 1 ? `.${digits.slice(1)}` : "";
    return `${sign}${digits[0]}${rest}e${exponent < 0 ? "-" : "+"}${String(Math.abs(exponent)).padStart(2, "0")}`;
  }
  if (exponent < 0) return `${sign}0.${"0".repeat(-exponent - 1)}${digits}`;
  const whole = digits.padEnd(exponent + 1, "0");
  return `${sign}${whole.slice(0, exponent + 1)}.${whole.slice(exponent + 1) || "0"}`;
}

const NON_PRINTABLE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}\p{Zs}]/u;

/** Python repr() of a str, used in the user-facing date error. */
export function pyRepr(text: string): string {
  const quote = text.includes("'") && !text.includes('"') ? '"' : "'";
  let out = quote;
  for (const char of text) {
    const code = char.codePointAt(0)!;
    if (char === quote || char === "\\") out += `\\${char}`;
    else if (char === "\n") out += "\\n";
    else if (char === "\r") out += "\\r";
    else if (char === "\t") out += "\\t";
    else if (char !== " " && NON_PRINTABLE.test(char)) {
      if (code <= 0xff) out += `\\x${code.toString(16).padStart(2, "0")}`;
      else if (code <= 0xffff) out += `\\u${code.toString(16).padStart(4, "0")}`;
      else out += `\\U${code.toString(16).padStart(8, "0")}`;
    } else out += char;
  }
  return out + quote;
}

function pyStr(value: string | number): string {
  if (typeof value === "string") return value;
  return Number.isInteger(value) ? BigInt(value).toString() : pyFloatRepr(value);
}

// Orders by code point, not by UTF-16 unit: surrogates (astral characters) sort after U+E000-U+FFFF.
function compareCodePoints(a: string, b: string): number {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    let left = a.charCodeAt(i);
    let right = b.charCodeAt(i);
    if (left === right) continue;
    if (left >= 0xd800 && right >= 0xd800) {
      left += left >= 0xe000 ? -0x800 : 0x2000;
      right += right >= 0xe000 ? -0x800 : 0x2000;
    }
    return left - right;
  }
  return a.length - b.length;
}

// Every row of a file has the same keys, so their sorted order and encoded text are worked out once.
let keyOrder: { keys: string[]; sorted: [key: string, prefix: string][] } = { keys: [], sorted: [] };

function sortedKeys(keys: string[]): [string, string][] {
  if (keys.length !== keyOrder.keys.length || keys.some((key, i) => key !== keyOrder.keys[i])) {
    keyOrder = { keys, sorted: [...keys].sort(compareCodePoints).map((key) => [key, `${JSON.stringify(key)}: `]) };
  }
  return keyOrder.sorted;
}

/** json.dumps(value, sort_keys=True, ensure_ascii=False) with Python's ", " and ": " separators. */
export function canonicalJson(value: unknown): string {
  if (value === null) return "null";
  if (typeof value === "boolean") return value ? "true" : "false";
  if (typeof value === "string") return JSON.stringify(value);
  if (typeof value === "number") {
    if (Number.isNaN(value)) return "NaN";
    if (!Number.isFinite(value)) return value < 0 ? "-Infinity" : "Infinity";
    if (Number.isSafeInteger(value)) return String(value);
    return Number.isInteger(value) ? BigInt(value).toString() : pyFloatRepr(value);
  }
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(", ")}]`;
  if (typeof value === "object") {
    const record = value as Record<string, unknown>;
    let body = "";
    for (const [key, prefix] of sortedKeys(Object.keys(record))) body += (body && ", ") + prefix + canonicalJson(record[key]);
    return `{${body}}`;
  }
  throw new TypeError(`canonicalJson cannot encode ${typeof value}`);
}

// ---- Parser.py functions ----------------------------------------------------------------------

export function isValidExportFilename(filename: string | null | undefined): boolean {
  return FILENAME_PATTERN.test(pyStrip(filename ?? ""));
}

export const fileSha256 = (data: Uint8Array | ArrayBuffer): Promise<string> => sha256(data as BufferSource);

export function nullish(value: RawValue): boolean {
  if (value === null || value === undefined) return true;
  if (typeof value === "number" && Number.isNaN(value)) return true;
  const text = pyStrip(pyStr(value));
  return text === "" || text === "/";
}

// At most 15 digits, so always a safe integer. "-0" is 0, as below.
const PLAIN_INTEGER = /^-?[0-9]{1,15}$/;

export function parseInteger(value: RawValue): number | null {
  if (nullish(value)) return null;
  if (typeof value === "number") return Math.trunc(value) || 0;
  if (PLAIN_INTEGER.test(value as string)) return Number(value) || 0;
  const text = pyStrip(value as string).replaceAll("₫", "").replaceAll("VND", "").replaceAll(",", "");
  const digits = Array.from(text).filter(isDecimalDigit).map(decimalDigitValue).join("");
  if (!digits) return null;
  const magnitude = BigInt(digits);
  const parsed = text.startsWith("-") ? -magnitude : magnitude;
  if (parsed > BigInt(Number.MAX_SAFE_INTEGER) || parsed < BigInt(Number.MIN_SAFE_INTEGER)) {
    throw new ValueError(OVERSIZED_INTEGER);
  }
  return Number(parsed);
}

// datetime.strptime(text, "%d/%m/%Y %H:%M:%S"): the same alternations as CPython's _strptime regex, with
// \d as any Unicode digit and the format's space as \s+. Unanchored on purpose: strptime matches a prefix
// and then rejects leftover text, which can differ from an anchored regex that backtracks into a longer match.
const D = "\\p{Nd}";
const DATE_PATTERN = new RegExp(
  `^(3[0-1]|[1-2]${D}|0[1-9]|[1-9]| [1-9])/(1[0-2]|0[1-9]|[1-9])/(${D}{4})[${PY_SPACE}]+` +
    `(2[0-3]|[0-1]${D}|${D}):([0-5]${D}|${D}):(6[0-1]|[0-5]${D}|${D})`,
  "u",
);

// Number() knows ASCII digits only and gives NaN (never 0 here) for those of another script.
const number2 = (text: string) => {
  const value = Number(text);
  return Number.isNaN(value) ? Number(Array.from(text, decimalDigitValue).join("")) : value;
};
const pad = (value: number, width: number) => String(value).padStart(width, "0");

/** Returns the naive local timestamp as "YYYY-MM-DD HH:MM:SS" (Python's str(datetime)), or null when empty. */
export function parseDate(value: RawValue, field?: string): string | null {
  if (nullish(value)) return null;
  const text = pyStrip(pyStr(value as string | number));
  const match = DATE_PATTERN.exec(text);
  if (match && match[0].length === text.length) {
    const [day, month, year, hour, minute, second] = match.slice(1).map((part) => number2(part.trim()));
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = month === 2 ? (leap ? 29 : 28) : [4, 6, 9, 11].includes(month) ? 30 : 31;
    // datetime() range rules: year 1-9999, a real calendar day, seconds 0-59 (the regex also lets 60 and 61 through).
    if (year >= 1 && day <= daysInMonth && second <= 59) {
      return `${pad(year, 4)}-${pad(month, 2)}-${pad(day, 2)} ${pad(hour, 2)}:${pad(minute, 2)}:${pad(second, 2)}`;
    }
  }
  const label = field ? `${field}: ` : "";
  throw new ValueError(`${label}ngày ${pyRepr(text)} không đúng định dạng dd/mm/yyyy hh:mm:ss`);
}

export function normalizeStatus(value: RawValue): string {
  if (nullish(value)) return "unknown";
  // STATUS_MAP is pinned to parser.py's table, so the other ways to write a status are folded onto its keys.
  const text = pyStrip(pyStr(value as string | number)).normalize("NFC").toLowerCase().replace("huỷ", "hủy");
  return STATUS_MAP.get(text) ?? "unknown";
}

/** Everything of a normalized row but its hash, which is taken over exactly these fields. */
function normalizeFields(row: RawRow, account: string): NormalizedRow {
  const accountKey = pyStrip(account).toUpperCase();
  if (!accountKey) throw new ValueError("Affiliate account không được để trống");
  const out: NormalizedRow = { account: accountKey };
  for (const header of EXPECTED_HEADERS) {
    const value = row[header];
    if (INT_FIELDS.has(header)) out[header] = parseInteger(value);
    else if (DATE_FIELDS.has(header)) out[header] = parseDate(value, header);
    // Id columns (ID_FIELDS) and text columns are both stripped text.
    else out[header] = nullish(value) ? null : pyStrip(pyStr(value as string | number));
  }
  out.status = normalizeStatus(out["Trạng thái quyết toán đơn hàng"]);
  if (!out["ID đơn hàng"] || !out["ID SKU"]) throw new ValueError("Thiếu ID đơn hàng hoặc ID SKU");
  out.estimated_commission = COMMISSION_EST_FIELDS.reduce((sum, field) => {
    const total = sum + ((out[field] as number | null) || 0);
    if (!Number.isSafeInteger(total)) throw new ValueError(OVERSIZED_INTEGER);
    return total;
  }, 0);
  out.gmv = out.GMV || 0;
  out.units_sold = out["Số món bán ra"] || 0;
  out.units_refunded = out["Số món đã hoàn tiền"] || 0;
  out.final_received = out["Tổng số tiền nhận được cuối cùng"];
  out.product_id = out["ID sản phẩm"];
  out.shop_id = out["Mã cửa hàng"];
  out.shop_name = out["Tên cửa hàng"];
  out.content_type = out["Loại nội dung"];
  out.content_id = out["Id nội dung"];
  out.order_type = out["Loại đơn hàng"];
  out.commission_type = out["Loại hoa hồng"];
  out.currency = out["Đơn vị tiền tệ"];
  out.business_key = `${accountKey}|${out["ID đơn hàng"] || ""}|${out["ID SKU"] || ""}`;
  return out;
}

const utf8 = new TextEncoder();
const hashedBytes = (fields: NormalizedRow) => utf8.encode(canonicalJson(fields));

export function normalizeRow(row: RawRow, account: string): NormalizedRow {
  const out = normalizeFields(row, account);
  out.normalized_hash = sha256Hex(hashedBytes(out));
  return out;
}

// The browser's SHA-256 is about ten times faster than the one in sha256.ts, and an import cannot do without crypto.subtle
// anyway: batchIdFor (cloud/ids.ts) needs it.
async function sha256(bytes: BufferSource): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
  let hex = "";
  for (const byte of digest) hex += HEX[byte];
  return hex;
}
const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, "0"));

// An import of thousands of rows stops this often to let the page paint and answer.
const SLICE_MS = 50;
// Not a timer: a hidden tab holds timers back to one a second.
export const nextTask = () =>
  new Promise<void>((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

// ---- Workbook reading -------------------------------------------------------------------------

// read-excel-file hands numbers to this callback as text. Wrapping them keeps a numeric cell apart from a
// text cell that merely looks like a number, which pandas stringifies differently.
type NumberText = { numberText: string };
const parseNumber = (numberText: string): NumberText => ({ numberText });

// pandas: openpyxl int/float cells; a float with an integer value becomes an int (no ".0"), others use repr().
function numberToString(text: string): string {
  const trimmed = text.trim();
  if (!/[.eE]/.test(trimmed)) return BigInt(trimmed).toString();
  const parsed = Number(trimmed);
  return Number.isInteger(parsed) ? BigInt(parsed).toString() : pyFloatRepr(parsed);
}

// openpyxl datetimes through dtype=str are str(datetime); a time-only cell is str(time). read-excel-file
// returns a Date whose UTC fields hold the wall-clock value and puts time-only cells on 1899-12-31.
function dateToString(date: Date): string {
  const micro = date.getUTCMilliseconds() ? `.${pad(date.getUTCMilliseconds() * 1000, 6)}` : "";
  const time = `${pad(date.getUTCHours(), 2)}:${pad(date.getUTCMinutes(), 2)}:${pad(date.getUTCSeconds(), 2)}${micro}`;
  if (date.getUTCFullYear() === 1899 && date.getUTCMonth() === 11 && date.getUTCDate() === 31) return time;
  return `${pad(date.getUTCFullYear(), 4)}-${pad(date.getUTCMonth() + 1, 2)}-${pad(date.getUTCDate(), 2)} ${time}`;
}

function cellToString(cell: string | boolean | Date | NumberText | null): string {
  if (cell === null) return "";
  // XML parsers (expat under openpyxl) turn a literal CR or CRLF in text into LF; read-excel-file keeps it.
  if (typeof cell === "string") return cell.replace(/\r\n?/g, "\n");
  if (typeof cell === "boolean") return cell ? "True" : "False";
  if (cell instanceof Date) return dateToString(cell);
  return numberToString(cell.numberText);
}

// pandas.io.common.mangle_dupe_names: a repeated header gets ".1", ".2" ...; unnamed columns are mangled last.
function mangleDupeNames(header: string[]): string[] {
  const names = header.map((name, i) => (name === "" ? `Unnamed: ${i}` : name));
  const unnamed = header.flatMap((name, i) => (name === "" ? [i] : []));
  const order = [...names.keys()].filter((i) => !unnamed.includes(i)).concat(unnamed);
  const counts = new Map<string, number>();
  for (const i of order) {
    const original = names[i];
    let name = original;
    let count = counts.get(name) ?? 0;
    while (count > 0) {
      counts.set(original, count + 1);
      name = `${original}.${count}`;
      count = names.includes(name) ? count + 1 : (counts.get(name) ?? 0);
    }
    names[i] = name;
    counts.set(name, count + 1);
  }
  return names;
}

// The import page shows this as it is, so it says what to do. Python lets BadZipFile, KeyError and the like escape
// (a 500); here every unreadable workbook is a ValueError.
const UNREADABLE_MESSAGE = "Không đọc được tệp Excel: tệp hỏng hoặc không phải .xlsx. Hãy tải lại tệp từ TikTok rồi nhập tệp mới.";

async function readTable(data: Uint8Array | ArrayBuffer, fractions: Set<string>): Promise<string[][]> {
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 3 && bytes[3] === 4)) throw new ValueError(UNREADABLE_MESSAGE);
  try {
    const sheet = await readSheet(bytes, { trim: false, parseNumber, worker: false });
    return sheet.map((row, r) => row.map((cell, c) => {
      const text = cellToString(cell);
      if (typeof cell === "object" && cell !== null && "numberText" in cell && !/^-?\d+$/.test(text)) fractions.add(`${r - 1}:${c}`);
      return text;
    }));
  } catch (error) {
    throw new ValueError(UNREADABLE_MESSAGE, { cause: error });
  }
}

const pyList = (items: string[]) => `[${items.map(pyRepr).join(", ")}]`;

/** A column the user matched to a TikTok field: `header` is the exact header text of the file. */
export interface ColumnAlias {
  header: string;
  field: string;
}
/** Extra header -> field pairs (the user's confirmed or remembered matches); they come after HEADER_ALIASES. */
export type ColumnAliases = ReadonlyMap<string, string>;

const EXPECTED_SET: ReadonlySet<string> = new Set(EXPECTED_HEADERS);
// Counts are numbers but not money: every other numeric field is an amount.
const COUNT_FIELDS: ReadonlySet<string> = new Set(["Số món bán ra", "Số món đã hoàn tiền"]);
// The only fields a suggestion may be preselected for: free-text names. Amounts, ids, dates, currency, status and the
// other classifying fields decide what a row is or is worth, so the user picks their column explicitly.
const DESCRIPTIVE_FIELDS: ReadonlySet<string> = new Set(["Tên sản phẩm", "Tên cửa hàng"]);

/** A sheet read once: `header` as pandas names the columns, `rawHeader` as written in the file, then the data rows. */
export interface ExportTable {
  header: string[];
  rawHeader: string[];
  dataRows: string[][];
  /** "data row:column" of the numeric cells with a fraction, which as text look like a thousands separator. */
  fractions?: ReadonlySet<string>;
}

export async function loadExport(data: Uint8Array | ArrayBuffer): Promise<ExportTable> {
  const fractions = new Set<string>();
  let table = await readTable(data, fractions);
  // pandas drops trailing empty cells and rows, then pads every row to the widest one.
  const lastRow = table.findLastIndex((row) => row.some((cell) => cell !== ""));
  table = table.slice(0, lastRow + 1);
  const width = table.reduce((widest, row) => Math.max(widest, row.findLastIndex((cell) => cell !== "") + 1), 0);
  table = table.map((row) => Array.from({ length: width }, (_, i) => row[i] ?? ""));

  const dataRows = table.slice(1);
  if (dataRows.length > MAX_IMPORT_ROWS) {
    throw new ValueError(
      `File có ${dataRows.length.toLocaleString("en-US")} dòng, vượt giới hạn ${MAX_IMPORT_ROWS.toLocaleString("en-US")} dòng`,
    );
  }
  return { header: mangleDupeNames(table[0] ?? []), rawHeader: table[0] ?? [], dataRows, fractions };
}

// `remembered` pairs apply to a header that occurs once in the file only; `confirmed` pairs are the user's explicit choice
// for this import and may also map a repeated header (its first copy keeps the plain name).
function renameColumns({ header, rawHeader }: ExportTable, remembered?: ColumnAliases, confirmed?: ColumnAliases): { columns: string[]; applied: ColumnAlias[] } {
  // Rename only when the file lacks the canonical column, so two columns never end up with one name.
  const held = new Set(header);
  const columns = header.map((name) => {
    const composed = name.normalize("NFC"); // separate accents look the same and are the same column
    const canonical = HEADER_ALIASES.get(composed) ?? (EXPECTED_SET.has(composed) ? composed : undefined);
    if (canonical === undefined || held.has(canonical)) return name;
    held.add(canonical);
    return canonical;
  });
  const applied: ColumnAlias[] = [];
  if (!remembered?.size && !confirmed?.size) return { columns, applied };
  // The user's pairs apply to an exact header only, never to a column that already is a TikTok field, and a field is
  // given to one column at most.
  const taken = new Set(columns);
  return {
    columns: columns.map((name) => {
      const field = confirmed?.get(name) ?? (rawHeader.filter((other) => other === name).length > 1 ? undefined : remembered?.get(name));
      if (field === undefined || !EXPECTED_SET.has(field) || EXPECTED_SET.has(name) || taken.has(field)) return name;
      taken.add(field);
      applied.push({ header: name, field });
      return field;
    }),
    applied,
  };
}

/** What the user has to decide for a file: which TikTok fields no column fills and which columns fit no field. */
export interface ColumnPlan {
  /** Required fields first, each in the order of EXPECTED_HEADERS. Only a `descriptive` field may be preselected. */
  missing: { field: string; required: boolean; money: boolean; descriptive: boolean }[];
  /**
   * Columns that are no TikTok field after the aliases, with their first three non-empty values. A column that is not
   * `stable` has a blank or repeated header cell, so its name (`Unnamed: 5`, `Name.1`) depends on its position and is
   * good for this import only.
   */
  unmatched: { header: string; samples: string[]; stable: boolean }[];
  /** The extra aliases that were used, so a caller can say that a remembered match worked. */
  applied: ColumnAlias[];
}

/** What is left to match in a sheet that `loadExport` read. */
export function inspectTable(table: ExportTable, remembered?: ColumnAliases, confirmed?: ColumnAliases): ColumnPlan {
  const { rawHeader, dataRows } = table;
  const { columns, applied } = renameColumns(table, remembered, confirmed);
  const present = new Set(columns);
  const missing = EXPECTED_HEADERS.filter((field) => !present.has(field)).map((field) => ({
    field,
    required: !OPTIONAL_HEADERS.has(field),
    money: INT_FIELDS.has(field) && !COUNT_FIELDS.has(field),
    descriptive: DESCRIPTIVE_FIELDS.has(field),
  }));
  const unmatched = columns.flatMap((name, i) =>
    EXPECTED_SET.has(name)
      ? []
      : [{
          header: name,
          samples: dataRows.map((cells) => cells[i]).filter((cell) => pyStrip(cell) !== "").slice(0, 3),
          stable: rawHeader[i] === name && name !== "" && rawHeader.filter((other) => other === name).length === 1,
        }],
  );
  return { missing: [...missing.filter((item) => item.required), ...missing.filter((item) => !item.required)], unmatched, applied };
}

// Most cells: "/", blank, "199000" or "-1.234.567". There is nothing to check in them.
const PLAIN = /^(?:\/|-?\d+(?:\.\d{3})*)?$/;
// In INT_FIELDS only because parser.py lists them: rates ("8.5%", "8.5%/5%") that feed no figure. Read as before.
const RATE_FIELDS: ReadonlySet<string> = new Set(["Tiêu chuẩn", "Quảng cáo cửa hàng", "TikTok thưởng", "Đối tác thưởng", "Phần chia doanh thu"]);
// A minus with nothing but currency marks before it. parser.py saw only "-" as the very first character.
const LEADING_MINUS = /^(?:[\s₫đĐ]|VND|VNĐ)*[-−]/u;
// A decimal or thousands mark with its digits, between digits or opening the number (not the dot of "VNĐ.39800").
const GROUPS = /(?<=\p{Nd}|^[-−+]?)[.,]\p{Nd}+/gu;

/**
 * The amounts and counts of a row, where parser.py kept every digit it saw. Only the cells it got wrong change: a numeric
 * cell with a fraction is rounded, a minus behind a currency sign or written as U+2212 counts, a count with zero decimals
 * is that count, and other text with a decimal part, or digits in parentheses, rejects the row instead of being guessed.
 */
function wholeAmounts(raw: Record<string, string>, fractions: ReadonlySet<string>): Record<string, string> {
  let out = raw;
  const put = (field: string, value: string) => {
    if (out === raw) out = { ...raw };
    out[field] = value;
  };
  for (const field of INT_FIELDS) {
    const text = raw[field];
    if (text === undefined || RATE_FIELDS.has(field)) continue;
    if (fractions.has(field)) {
      const value = Number(text);
      put(field, String(Math.sign(value) * Math.round(Math.abs(value))));
      continue;
    }
    // A zero was read as zero however it is written.
    if (PLAIN.test(text) || !Array.from(text).some((char) => isDecimalDigit(char) && decimalDigitValue(char) > 0)) continue;
    const minus = LEADING_MINUS.exec(text);
    const amount = pyStrip(text.slice(minus?.[0].length ?? 0).replaceAll("₫", "").replaceAll("VND", ""));
    const count = COUNT_FIELDS.has(field) ? /^(\p{Nd}+)[.,]0{1,2}$/u.exec(amount) : null;
    const last = amount.match(GROUPS)?.at(-1);
    if (!count && (/\([^()\p{Nd}]*\p{Nd}[^()]*\)/u.test(amount) || (last !== undefined && Array.from(last).length !== 4))) {
      throw new ValueError(`${field}: số ${pyRepr(pyStrip(text))} không đúng định dạng`);
    }
    if (count) put(field, (minus ? "-" : "") + count[1]);
    else if (minus) put(field, `-${text.slice(minus[0].length)}`);
  }
  return out;
}

/**
 * Reads a TikTok export. A broken row comes back as `{_row_number, _rejected}` so the rest of the file still
 * imports; only a file that cannot be read, lacks columns or has too many rows throws, always as a ValueError. `warnings` mirrors the
 * warnings.warn() calls of parser.read_xlsx (missing optional tax columns, unknown extra columns). `extraAliases` maps
 * the exact header of a renamed column that occurs once in the file to its TikTok field; a file that already matches reads the same without it.
 */
export async function readXlsx(
  data: Uint8Array | ArrayBuffer,
  account: string,
  extraAliases?: ColumnAliases,
): Promise<{ rows: ImportRow[]; warnings: string[] }> {
  return parseExport(await loadExport(data), account, extraAliases, undefined, true);
}

/**
 * A sort key for how far an export has got: its latest settlement date, then its latest order date. A later export of the
 * same range never has an earlier one, so files picked together are imported in this order. Null when the file cannot be
 * dated: a date column is missing (renamed and not matched yet) or both are empty.
 * shortcut: with no shared line to prove the order (see oldestFirst), ranges that only overlap can sort wrong.
 */
export function exportRecency(table: ExportTable, remembered?: ColumnAliases): string | null {
  const { columns } = renameColumns(table, remembered);
  const latest = (name: string) => {
    const at = columns.indexOf(name);
    if (at < 0) return null;
    let best = "";
    for (const cells of table.dataRows) {
      try {
        const date = parseDate(cells[at]);
        if (date && date > best) best = date;
      } catch (error) {
        if (!(error instanceof ValueError)) throw error;
      }
    }
    return best.padEnd(19); // a space sorts before any digit, so no settlement yet is the oldest
  };
  const settled = latest("Ngày quyết toán hoa hồng");
  const ordered = latest("Ngày đặt hàng");
  return settled === null || ordered === null || !(settled + ordered).trim() ? null : settled + ordered;
}

/** The lines an export shows as still pending, and those it shows at an end (settled or ineligible). */
export function lineProgress(table: ExportTable, remembered?: ColumnAliases): { pending: Set<string>; final: Set<string> } {
  const { columns } = renameColumns(table, remembered);
  const [order, sku, status] = ["ID đơn hàng", "ID SKU", "Trạng thái quyết toán đơn hàng"].map((name) => columns.indexOf(name));
  const pending = new Set<string>();
  const final = new Set<string>();
  for (const cells of table.dataRows) {
    const state = normalizeStatus(cells[status]);
    if (state === "unknown" || nullish(cells[order]) || nullish(cells[sku])) continue;
    (state === "pending" ? pending : final).add(`${pyStrip(cells[order])}|${pyStrip(cells[sku])}`);
  }
  return { pending, final };
}

/**
 * Files in the order to import them: by `key` (exportRecency), then file time, then name, except that a file showing a
 * line pending goes before one that shows the same line settled or ineligible. A line is taken not to go back, so that is
 * proof whatever the dates say. Files that contradict each other keep the sorted order.
 */
export function oldestFirst<T extends { key: string; modified: number; name: string; pending: ReadonlySet<string>; final: ReadonlySet<string> }>(files: readonly T[]): T[] {
  const compare = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
  const left = [...files].sort((a, b) => compare(a.key, b.key) || a.modified - b.modified || compare(a.name, b.name));
  const behind = (a: T, b: T) => [...a.pending].some((line) => b.final.has(line));
  const proven = left.flatMap((a) => left.filter((b) => a !== b && behind(a, b) && !behind(b, a)).map((b) => [a, b]));
  const ordered: T[] = [];
  while (left.length) {
    const next = left.findIndex((file) => !proven.some(([older, newer]) => newer === file && left.includes(older)));
    ordered.push(...left.splice(Math.max(next, 0), 1));
  }
  return ordered;
}

/**
 * `readXlsx` on a sheet already read by `loadExport`, so a caller that inspected it first parses the file once. Only
 * readXlsx, which the Python oracle pins, reads amounts `asPython`.
 */
export async function parseExport(table: ExportTable, account: string, remembered?: ColumnAliases, confirmed?: ColumnAliases, asPython = false): Promise<{ rows: ImportRow[]; warnings: string[] }> {
  const { dataRows, fractions } = table;
  const { columns } = renameColumns(table, remembered, confirmed);

  const warnings: string[] = [];
  const present = new Set(columns);
  const missingOptional = EXPECTED_HEADERS.filter((h) => !present.has(h) && OPTIONAL_HEADERS.has(h));
  if (missingOptional.length) {
    warnings.push(`Thiếu ${missingOptional.length} cột thuế, để trống: ${pyList(missingOptional)}`);
  }
  const missing = EXPECTED_HEADERS.filter((h) => !present.has(h) && !OPTIONAL_HEADERS.has(h));
  if (missing.length) {
    const examples = missing.slice(0, 3).join(", ");
    throw new ValueError(
      `File thiếu ${missing.length} cột bắt buộc của TikTok (vd. ${examples}${missing.length > 3 ? "…" : ""}). ` +
        "Hãy kiểm tra lại đúng file affiliate_orders vừa xuất từ TikTok.",
    );
  }
  const unknown = columns.filter((h) => !EXPECTED_HEADERS.includes(h));
  if (unknown.length) warnings.push(`Bỏ qua ${unknown.length} cột lạ ngoài 47 cột TikTok: ${pyList(unknown)}`);

  const rows: ImportRow[] = [];
  while (rows.length < dataRows.length) {
    const started = performance.now();
    const hashes: Promise<void>[] = [];
    do {
      const rowNumber = rows.length + 2; // row 1 of the Excel file is the header
      const cells = dataRows[rows.length];
      const raw: Record<string, string> = Object.fromEntries(columns.map((name, i) => [name, cells[i]]));
      try {
        const inRow = fractions?.size ? columns.filter((_, i) => fractions.has(`${rows.length}:${i}`)) : [];
        const fields = normalizeFields(asPython ? raw : wholeAmounts(raw, new Set(inRow)), account);
        const bytes = hashedBytes(fields);
        // Not a copy: about sixty keys per row add up. The hash is filled in below.
        const row: ImportRow = Object.assign(fields, { normalized_hash: "", _raw: raw, _row_number: rowNumber });
        hashes.push(sha256(bytes).then((hash) => void (row.normalized_hash = hash)));
        rows.push(row);
      } catch (error) {
        if (!(error instanceof ValueError)) throw error;
        rows.push({ _row_number: rowNumber, _rejected: { row_number: rowNumber, reason: error.message } });
      }
    } while (rows.length < dataRows.length && performance.now() - started < SLICE_MS);
    await Promise.all(hashes);
    await nextTask();
  }
  return { rows, warnings };
}
