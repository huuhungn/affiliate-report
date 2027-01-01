// The Excel file of an export sheet, built in the browser: same sheet name, header row, frozen first row, filter and
// date-time cells as the pandas/openpyxl file the retired desktop data API sent (api.py `_xlsx_response`).
import writeXlsxFile from "write-excel-file/universal-single-thread";
import type { SheetData } from "../engine/reports.ts";

export const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";
const DATE_FORMAT = "yyyy-mm-dd hh:mm:ss";

export async function sheetToXlsx(sheet: SheetData): Promise<ArrayBuffer> {
  const dates = new Set(sheet.dateColumns);
  const body = sheet.rows.map((row) => row.map((value, at) => (typeof value === "string" && dates.has(sheet.columns[at]) ? new Date(`${value.replace(" ", "T")}Z`) : value)));
  return writeXlsxFile([sheet.columns, ...body] as never, {
    sheet: sheet.name,
    dateFormat: DATE_FORMAT,
    stickyRowsCount: 1,
    // the range openpyxl's `worksheet.dimensions` gives: header and data, every column; sums below stay out of a sort
    autoFilter: { from: { row: 1, column: 1 }, to: { row: sheet.rows.length + 1 - (sheet.footerRows ?? 0), column: sheet.columns.length } },
  }).toArrayBuffer();
}
