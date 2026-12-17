// Every Firestore field write goes through src/lib/cloud/write.ts, which builds FieldPath from segments, because
// account codes contain dots (SARAH.REIGN). The lint rule in eslint.config.mjs keeps the SDK's writers out of every
// other module; this runs ESLint on sample code as if it sat in the app.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const eslint = new ESLint({ cwd });

async function fieldWriteErrors(code, file) {
  const [result] = await eslint.lintText(code, { filePath: `${cwd}${file}` });
  return result.messages.filter((message) => message.ruleId === "no-restricted-imports" || message.ruleId === "no-restricted-syntax");
}

const BAD = [
  'import { updateDoc } from "firebase/firestore";\nawait updateDoc(ref, "targets.SARAH.REIGN.2026-12", { value: 1 });',
  'import { updateDoc } from "firebase/firestore";\nawait updateDoc(ref, new FieldPath("targets", "SARAH.REIGN"), 1);',
  'import { updateDoc as save } from "firebase/firestore";\nawait save(ref, `targets.${account}.${month}`, 1);',
  'import { setDoc } from "firebase/firestore";\nawait setDoc(ref, {}, { mergeFields: ["targets.SARAH.REIGN"] });',
  'import { writeBatch } from "firebase/firestore";\nwriteBatch(db).update(ref, "targets.SARAH.REIGN", 1);',
  'import { runTransaction } from "firebase/firestore";\nawait runTransaction(db, async (tx) => tx.update(ref, "a.b", 1));',
  'import { FieldPath } from "firebase/firestore";\nnew FieldPath("a", "b");',
  'import * as store from "firebase/firestore";\nstore.updateDoc(ref, "a.b", 1);',
  'import { updateDoc } from "firebase/firestore/lite";\nupdateDoc(ref, "a.b", 1);',
  'const { updateDoc } = await import("firebase/firestore");\nupdateDoc(ref, "a.b", 1);',
  'const { updateDoc } = require("firebase/firestore");\nupdateDoc(ref, "a.b", 1);',
];

const GOOD = [
  // The helper: segments in, FieldPath built inside write.ts.
  'import { updateFields } from "./write";\nimport { targetPath } from "./field-paths";\nawait updateFields(ref, [[targetPath(code, month), { value: 1 }]]);',
  // Reading and querying are not writes.
  'import { doc, getDoc, onSnapshot, query, where } from "firebase/firestore";\nawait getDoc(doc(db, "users/a/meta/settings"));',
];

for (const code of BAD) {
  for (const file of ["src/lib/cloud/sync.ts", "src/components/pages/targets.tsx", "src/lib/other.ts"]) {
    test(`refused in ${file}: ${code.split("\n")[0]}`, async () => {
      const found = await fieldWriteErrors(code, file);
      assert.ok(found.length > 0, "the rule did not fire");
      assert.match(found[0].message, /write\.ts/);
    });
  }
}

for (const code of GOOD) {
  test(`allowed outside write.ts: ${code.split("\n")[0]}`, async () => {
    assert.deepStrictEqual(await fieldWriteErrors(code, "src/lib/cloud/sync.ts"), []);
  });
}

test("write.ts itself may import the writers", async () => {
  assert.deepStrictEqual(await fieldWriteErrors(BAD[0], "src/lib/cloud/write.ts"), []);
  assert.deepStrictEqual(await fieldWriteErrors(BAD[6], "src/lib/cloud/write.ts"), []);
});

test("the real write module passes the rule it is exempt from, and no other source imports a writer", async () => {
  const results = await eslint.lintFiles(["src/**/*.{ts,tsx,js,jsx,mjs}"]);
  const offenders = results.flatMap((result) => result.messages.filter((m) => m.ruleId?.startsWith("no-restricted")).map(() => result.filePath));
  assert.deepStrictEqual(offenders, []);
});
