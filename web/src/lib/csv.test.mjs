import assert from "node:assert/strict";
import test from "node:test";

import { buildCsv, csvCell } from "./csv.ts";

test("cells with commas, quotes or line breaks are quoted", () => {
  assert.equal(csvCell("a,b"), '"a,b"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell("line\nbreak"), '"line\nbreak"');
  assert.equal(csvCell(null), "");
  assert.equal(csvCell(undefined), "");
});

test("text a spreadsheet would run as a formula gets a leading quote", () => {
  for (const text of ["=1+1", "+1+1", "-1+1", "@SUM(A1)", "\t=1", "\r=1", "-cmd|' /C calc'!A0"]) {
    assert.ok(csvCell(text).replace(/^"/, "").startsWith("'"), text);
  }
  assert.equal(csvCell("=HYPERLINK(\"x\",\"y\")"), '"\'=HYPERLINK(""x"",""y"")"');
});

test("numbers and numeric strings are never prefixed", () => {
  assert.equal(csvCell(-12000), "-12000");
  assert.equal(csvCell("-12000"), "-12000");
  assert.equal(csvCell("+84"), "+84");
  assert.equal(csvCell("585341095462143090"), "585341095462143090");
  assert.equal(csvCell("Áo thun"), "Áo thun");
});

test("the file starts with a UTF-8 BOM and keeps Vietnamese text", () => {
  const csv = buildCsv(["name", "gmv"], [{ name: "Áo thun, size M", gmv: -5 }, { name: "=2+2", gmv: 7 }]);
  assert.equal(csv, '\uFEFFname,gmv\n"Áo thun, size M",-5\n\'=2+2,7');
});
