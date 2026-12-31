// Parser tests: unit checks of the Python-semantics helpers, then the oracle.
//
// The oracle parses every fixture workbook of the frozen golden set (engine-testkit.mjs) with the TypeScript port and
// deep-equals the result with what the Python parser produced before v3.2 removed it.
//
// Comparison policy for the engine slices that follow (the parser itself only has strings and integers):
//   - money, counts, ids, hashes and dates compare exactly (deepStrictEqual, no tolerance);
//   - rates and ratios compare with Math.abs(ts - python) <= 1e-9.
import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";

import {
  COMMISSION_EST_FIELDS,
  DATE_FIELDS,
  EXPECTED_HEADERS,
  FILENAME_REJECT_MESSAGE,
  HEADER_ALIASES,
  exportRecency,
  ID_FIELDS,
  INT_FIELDS,
  MAX_IMPORT_ROWS,
  OPTIONAL_HEADERS,
  STATUS_MAP,
  ValueError,
  canonicalJson,
  fileSha256,
  isValidExportFilename,
  normalizeRow,
  normalizeStatus,
  nullish,
  parseDate,
  parseInteger,
  pyFloatRepr,
  pyRepr,
  pyStrip,
  readXlsx,
} from "./parser.ts";
import { sha256Hex } from "./sha256.ts";
import { GOLDEN } from "./engine-testkit.mjs";


const baseRow = () => ({
  "ID đơn hàng": "O-1",
  "ID SKU": "S-1",
  "Giá": "199.000",
  "GMV": "398.000",
  "Hoa hồng tiêu chuẩn ước tính": "39.800",
  "Thưởng ước tính": "1.000",
  "Trạng thái quyết toán đơn hàng": "Đã quyết toán",
  "Ngày đặt hàng": "01/12/2026 10:15:30",
  "Agency": "A",
});

test("sha256 matches node:crypto for every padding length and a large input", async () => {
  assert.equal(sha256Hex(new Uint8Array()), "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855");
  assert.equal(sha256Hex(new TextEncoder().encode("abc")), "ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad");
  for (let length = 0; length < 200; length++) {
    const bytes = randomBytes(length);
    assert.equal(sha256Hex(bytes), createHash("sha256").update(bytes).digest("hex"), `length ${length}`);
  }
  const big = randomBytes(1_000_003);
  const expected = createHash("sha256").update(big).digest("hex");
  assert.equal(sha256Hex(big), expected);
  assert.equal(await fileSha256(big), expected);
  assert.equal(await fileSha256(big.buffer.slice(big.byteOffset, big.byteOffset + big.length)), expected);
});

test("Python string semantics: strip, float repr, str repr", () => {
  // Python strips \x1c-\x1f and \x85 but keeps \ufeff; JavaScript trim() does the opposite.
  assert.equal(pyStrip("\x85\x1c a b \u3000\xa0"), "a b");
  assert.equal(pyStrip("\ufeffa"), "\ufeffa");
  for (const text of [" a b", "a b ", "a b"]) assert.equal(pyStrip(text), "a b");
  const floats = [
    [0.1, "0.1"], [1.5, "1.5"], [100.5, "100.5"], [1e-7, "1e-07"], [0.0001, "0.0001"], [0.00001, "1e-05"],
    [1e16, "1e+16"], [1.2345678901234568e17, "1.2345678901234568e+17"], [123456789.12345678, "123456789.12345678"],
    [5e-324, "5e-324"], [-2500.75, "-2500.75"], [0.30000000000000004, "0.30000000000000004"], [1e300, "1e+300"],
    [123456789012345.6, "123456789012345.6"], [1234567890123456.8, "1234567890123456.8"], [0, "0.0"], [-0, "-0.0"],
  ];
  for (const [value, expected] of floats) assert.equal(pyFloatRepr(value), expected);
  assert.equal(pyRepr("a'b"), `"a'b"`);
  assert.equal(pyRepr(`a'b"c`), `'a\\'b"c'`);
  assert.equal(pyRepr("tab\tnl\ncr\r\\ \x00 \x85 \xa0 é 😀 \u200b"), `'tab\\tnl\\ncr\\r\\\\ \\x00 \\x85 \\xa0 é 😀 \\u200b'`);
});

test("canonicalJson matches json.dumps(sort_keys=True, ensure_ascii=False, default=str)", () => {
  // Expected strings come from Python 3.12 json.dumps with those arguments.
  assert.equal(canonicalJson({ b: 1, a: null, c: [] , d: {} }), '{"a": null, "b": 1, "c": [], "d": {}}');
  assert.equal(
    canonicalJson({ "z": "Áo thun 😀 \u2028", "ä": [1, "x", { "y": true, "X": false }], "quote\"key": "back\\slash\n\t\x01\x7f" }),
    '{"quote\\"key": "back\\\\slash\\n\\t\\u0001\x7f", "z": "Áo thun 😀 \u2028", "ä": [1, "x", {"X": false, "y": true}]}',
  );
  // Keys sort by code point: U+FF5E (BMP) sorts before U+1F600 (astral), the reverse of UTF-16 unit order.
  assert.equal(canonicalJson({ "\u{1F600}": 1, "\uFF5E": 2 }), '{"\uFF5E": 2, "\u{1F600}": 1}');
  assert.equal(canonicalJson([1.5, -0.25, 1e-7, 10 ** 21, Number.NaN, 12345678901234]), "[1.5, -0.25, 1e-07, 1000000000000000000000, NaN, 12345678901234]");
  // Past 2^53 every digit is written out, where String() rounds.
  assert.equal(canonicalJson([2 ** 53, 123456789012345680000, -0]), "[9007199254740992, 123456789012345683968, 0]");
  assert.throws(() => canonicalJson(undefined), TypeError);
});

test("nullish, parseInteger, normalizeStatus", () => {
  for (const value of [null, undefined, Number.NaN, "", "  ", "/", " / ", "\x85"]) assert.equal(nullish(value), true, String(value));
  for (const value of ["0", "x", "//", 0]) assert.equal(nullish(value), false, String(value));
  const ints = [
    ["199.000", 199000], ["1,234 VND", 1234], ["₫ -5,000", 5000], ["--5", -5], ["-0", 0], ["1.5", 15], ["\u0663\u0664", 34],
    ["abc", null], ["", null], ["/", null], ["+7", 7], [1.9, 1], [-0.4, 0], ["9007199254740991", 9007199254740991],
    ["-000000000000000", 0], ["-123456789012345", -123456789012345], ["1234567890123456", 1234567890123456], [" 42 ", 42],
  ];
  for (const [text, expected] of ints) assert.equal(parseInteger(text), expected, String(text));
  assert.throws(() => parseInteger("9007199254740993"), ValueError);
  assert.equal(normalizeStatus(" ĐÃ QUYẾT TOÁN "), "settled");
  assert.equal(normalizeStatus("AwaitingPayment"), "pending");
  assert.equal(normalizeStatus("constructor"), "unknown");
  assert.equal(normalizeStatus(null), "unknown");
});

test("parseDate returns the naive timestamp text and Python's error message", () => {
  assert.equal(parseDate("01/12/2026 10:15:30"), "2026-12-01 10:15:30");
  assert.equal(parseDate("1/2/0999 3:4:5"), "0999-02-01 03:04:05");
  assert.equal(parseDate("29/02/2028 23:59:59"), "2028-02-29 23:59:59");
  assert.equal(parseDate("01/12/\u0662\u0660\u0662\u0666 10:1\u0665:3\u0660"), parseDate("01/12/2026 10:15:30"));
  assert.equal(parseDate("/"), null);
  const message = (text) => {
    try {
      parseDate(text, "Ngày đặt hàng");
    } catch (error) {
      assert.ok(error instanceof ValueError);
      return error.message;
    }
    return "no error";
  };
  const expected = (shown) => `Ngày đặt hàng: ngày ${shown} không đúng định dạng dd/mm/yyyy hh:mm:ss`;
  assert.equal(message("29/02/2027 10:00:00"), expected("'29/02/2027 10:00:00'"));
  assert.equal(message("01/01/2026 10:00:60"), expected("'01/01/2026 10:00:60'"));
  assert.equal(message("01/01/0000 10:00:00"), expected("'01/01/0000 10:00:00'"));
  assert.equal(message("2026-12-01 10:00:00"), expected("'2026-12-01 10:00:00'"));
  assert.equal(message("it's"), expected(`"it's"`));
});

test("filename filter", () => {
  for (const name of ["affiliate_orders_1.xlsx", "AFFILIATE_ORDERS.XLSX", " affiliate_orders_1.xlsx\n", "0f8fad5b-d9cb-469f-a165-70867728950e_affiliate_orders_9.xlsx"]) {
    assert.equal(isValidExportFilename(name), true, name);
  }
  for (const name of ["", null, "orders.xlsx", "affiliate_orders_1.xls", "x_affiliate_orders_1.xlsx", "affiliate_orders\nx.xlsx"]) {
    assert.equal(isValidExportFilename(name), false, String(name));
  }
});

test("normalizeRow: hash pair, business key, derived fields and rejections", () => {
  const a = normalizeRow(baseRow(), " acc ");
  const b = normalizeRow({ ...baseRow(), Agency: "B" }, "ACC");
  assert.equal(a.business_key, "ACC|O-1|S-1");
  assert.equal(b.business_key, a.business_key);
  assert.notEqual(a.normalized_hash, b.normalized_hash, "a header the app does not read still changes the hash");
  assert.equal(a.normalized_hash, normalizeRow(baseRow(), "acc").normalized_hash);
  // Reference value from Python 3.12: normalize_row(row, " acc ")["normalized_hash"].
  assert.equal(a.normalized_hash, "a3b05aed4ffce0ffb8cd0cb3c7c22f007eb5e7c7fa5b2d010c7a696741244275");
  assert.equal(a.estimated_commission, 40800);
  assert.equal(a.gmv, 398000);
  assert.equal(a.status, "settled");
  assert.equal(a["Ngày đặt hàng"], "2026-12-01 10:15:30");
  assert.equal(a["Giá"], 199000);
  assert.equal(a["ID sản phẩm"], null);
  assert.deepEqual(Object.keys(a).filter((key) => EXPECTED_HEADERS.includes(key)).length, EXPECTED_HEADERS.length);
  assert.throws(() => normalizeRow({ ...baseRow(), "ID SKU": " / " }, "a"), { message: "Thiếu ID đơn hàng hoặc ID SKU" });
  assert.throws(() => normalizeRow(baseRow(), " \x85 "), { message: "Affiliate account không được để trống" });
});

test("an oversized integer or commission sum rejects the row instead of losing digits", () => {
  const oversized = "Số nguyên vượt quá giới hạn xử lý";
  const big = { ...baseRow(), "Giá": "9007199254740993" };
  assert.throws(() => normalizeRow(big, "a"), { message: oversized });
  const sum = { ...baseRow(), "Hoa hồng tiêu chuẩn ước tính": "9007199254740000", "Thưởng ước tính": "9007199254740000" };
  assert.throws(() => normalizeRow(sum, "a"), { message: oversized });
  assert.equal(normalizeRow({ ...baseRow(), "Thưởng ước tính": "9007199254740000", "Hoa hồng tiêu chuẩn ước tính": "-5" }, "a").estimated_commission, 9007199254739995);
});

test("an unreadable workbook is always a ValueError", async () => {
  // What the import page shows says what to do about it, whether the file is no zip at all or a broken one.
  const unreadable = { name: "ValueError", message: "Không đọc được tệp Excel: tệp hỏng hoặc không phải .xlsx. Hãy tải lại tệp từ TikTok rồi nhập tệp mới." };
  await assert.rejects(readXlsx(new Uint8Array([1, 2, 3]), "a"), unreadable);
  await assert.rejects(readXlsx(new Uint8Array(), "a"), ValueError);
  // A zip signature with nothing valid behind it reaches the library, whose own error must not escape.
  await assert.rejects(readXlsx(new Uint8Array([0x50, 0x4b, 3, 4, 0, 0, 0, 0, 0, 0]), "a"), unreadable);
});

// ---- Oracle -------------------------------------------------------------------------------------

test("oracle: constant tables equal parser.py's", () => {
  const golden = JSON.parse(readFileSync(`${GOLDEN}constants.json`, "utf8"));
  const sorted = (values) => [...values].sort();
  assert.deepStrictEqual([...EXPECTED_HEADERS], golden.EXPECTED_HEADERS);
  assert.deepStrictEqual([...HEADER_ALIASES], golden.HEADER_ALIASES);
  assert.deepStrictEqual(sorted(OPTIONAL_HEADERS), sorted(golden.OPTIONAL_HEADERS));
  assert.equal(MAX_IMPORT_ROWS, golden.MAX_IMPORT_ROWS);
  assert.deepStrictEqual(sorted(ID_FIELDS), sorted(golden.ID_FIELDS));
  assert.deepStrictEqual(sorted(INT_FIELDS), sorted(golden.INT_FIELDS));
  assert.deepStrictEqual(sorted(DATE_FIELDS), sorted(golden.DATE_FIELDS));
  assert.deepStrictEqual([...COMMISSION_EST_FIELDS], golden.COMMISSION_EST_FIELDS);
  assert.deepStrictEqual([...STATUS_MAP], golden.STATUS_MAP);
  assert.equal(FILENAME_REJECT_MESSAGE, golden.FILENAME_REJECT_MESSAGE);
});

test("oracle: filename verdicts equal Python's", () => {
  for (const { name, valid } of JSON.parse(readFileSync(`${GOLDEN}filenames.json`, "utf8"))) {
    assert.equal(isValidExportFilename(name), valid, JSON.stringify(name));
  }
});

{
  const goldenFiles = readdirSync(GOLDEN).filter((name) => name.endsWith(".xlsx.json")).sort();
  let rowsCompared = 0;
  test(`oracle: ${goldenFiles.length} fixtures`, async (t) => {
    for (const file of goldenFiles) {
      const golden = JSON.parse(readFileSync(`${GOLDEN}${file}`, "utf8"));
      await t.test(golden.fixture, async () => {
        const bytes = new Uint8Array(readFileSync(`${GOLDEN}${golden.fixture}`));
        assert.equal(bytes.length, golden.bytes);
        assert.equal(await fileSha256(bytes), golden.file_sha256);
        assert.equal(isValidExportFilename(golden.fixture), golden.filename_valid);
        if (golden.error) {
          await assert.rejects(readXlsx(bytes, golden.account), (error) => {
            // Every unreadable file is a ValueError here; Python's own text is compared only where it is ours.
            assert.ok(error instanceof ValueError, `Python raised ${golden.error.type}`);
            if (golden.error.compare_message) assert.equal(error.message, golden.error.message);
            return true;
          });
          return;
        }
        const { rows, warnings } = await readXlsx(bytes, golden.account);
        assert.deepStrictEqual(warnings, golden.warnings);
        assert.equal(rows.length, golden.rows.length);
        rows.forEach((row, index) => assert.deepStrictEqual(row, golden.rows[index], `${golden.fixture} row ${row._row_number}`));
        rowsCompared += rows.length;
      });
    }
    t.diagnostic(`${goldenFiles.length} fixtures, ${rowsCompared} rows compared`);
  });
}

test("an export is dated by its latest settlement, then its latest order, so older files sort first", () => {
  const columns = ["Ngày đặt hàng", "Ngày quyết toán hoa hồng"];
  const table = (...rows) => ({ header: columns, rawHeader: columns, dataRows: rows });
  const unsettled = table(["20/03/2026 08:00:00", ""], ["not a date", ""]);
  const early = table(["01/03/2026 08:00:00", "15/03/2026 08:00:00"]);
  const later = table(["01/03/2026 08:00:00", "02/04/2026 08:00:00"]);
  const longer = table(["05/03/2026 08:00:00", "15/03/2026 08:00:00"]);
  const key = (item) => exportRecency(item);
  assert.deepEqual([later, longer, unsettled, early].map(key).sort(), [unsettled, early, longer, later].map(key));
  // A missing date column, or no date at all, leaves the file undated.
  assert.equal(exportRecency({ header: ["Ngày đặt hàng"], rawHeader: ["Ngày đặt hàng"], dataRows: [["01/03/2026 08:00:00"]] }), null);
  assert.equal(exportRecency(table(["", ""])), null);
});
