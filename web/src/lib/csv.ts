// A leading BOM makes Excel on Windows read the file as UTF-8 (Vietnamese text stays intact).
const BOM = "\uFEFF";
const FORMULA_START = /^[=+\-@\t\r]/;

export function csvCell(value: unknown) {
  let text = value == null ? "" : String(value);
  // Spreadsheets run a text cell starting with these as a formula; a real number (-12000) stays a number.
  if (typeof value === "string" && FORMULA_START.test(text) && Number.isNaN(Number(text))) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function buildCsv<Row>(columns: Array<keyof Row & string>, rows: Row[]) {
  return BOM + [columns.join(","), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(","))].join("\n");
}
