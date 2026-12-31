import assert from "node:assert/strict";
import test from "node:test";

import { searchMatcher } from "./text-search.ts";

test("a search typed without marks finds Vietnamese text, in any letter case and either Unicode form", () => {
  for (const query of ["noi chien", "NOI  CHIEN", " chien ", ""]) {
    assert.equal(searchMatcher(query)("Nồi chiên không dầu 6L"), true, query);
    assert.equal(searchMatcher(query)("Nồi chiên không dầu 6L".normalize("NFD")), true, query);
  }
  assert.equal(searchMatcher("don hang")("Đơn hàng"), true);
  assert.equal(searchMatcher("576000000001797")("576000000001797"), true);
  assert.equal(searchMatcher("noi com")("Nồi chiên"), false);
});

test("a search typed with marks asks for those marks", () => {
  assert.equal(searchMatcher("bò")("Sốt bơ"), false);
  assert.equal(searchMatcher("bò")("Khô BÒ"), true);
  assert.equal(searchMatcher("đèn".normalize("NFD"))("Đèn ngủ"), true);
  assert.equal(searchMatcher("đen")("Đèn ngủ"), false);
});
