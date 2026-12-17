// The cloud store must never pass a dotted string as a Firestore field path (account codes contain dots). The rule
// lives in eslint.config.mjs; this runs ESLint on sample code as if it sat in src/lib/cloud/.
import assert from "node:assert/strict";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ESLint } from "eslint";

const cwd = fileURLToPath(new URL("../../", import.meta.url));
const eslint = new ESLint({ cwd });

async function messages(code, file = "src/lib/cloud/sample.ts") {
  const [result] = await eslint.lintText(code, { filePath: `${cwd}${file}` });
  return result.messages.filter((message) => message.ruleId === "no-restricted-syntax");
}

const BAD = [
  'await updateDoc(ref, "targets.SARAH.REIGN.2026-12", { value: 1 });',
  "await updateDoc(ref, `targets.${account}.${month}`, { value: 1 });",
  'await updateDoc(ref, new FieldPath("prefs", "a"), 1, "targets.SARAH.REIGN.2026-12", 2);',
  'await updateDoc(ref, { "targets.SARAH.REIGN.2026-12": { value: 1 } });',
  "await updateDoc(ref, { [`targets.${account}.${month}`]: { value: 1 } });",
  'await transaction.update(ref, "targets.SARAH.REIGN.2026-12", { value: 1 });',
  'await setDoc(ref, { targets: {} }, { mergeFields: ["targets.SARAH.REIGN.2026-12"] });',
];

const GOOD = [
  'await updateDoc(ref, new FieldPath("targets", "SARAH.REIGN", "2026-12"), { value: 1 });',
  'await updateDoc(ref, "settingsRev", 4);',
  'await updateDoc(ref, targetPath(code, month), { value: 1 }, "settingsRev", 4);',
  'await setDoc(ref, { targets: {} }, { mergeFields: [new FieldPath("targets", "SARAH.REIGN")] });',
  'await updateDoc(ref, new FieldPath("prefs", "name"), "a.b");',
];

for (const code of BAD) {
  test(`refused in the cloud folder: ${code}`, async () => {
    const found = await messages(code);
    assert.ok(found.length > 0, "the rule did not fire");
    assert.match(found[0].message, /FieldPath/);
  });
}

for (const code of GOOD) {
  test(`allowed in the cloud folder: ${code}`, async () => {
    assert.deepStrictEqual(await messages(code), []);
  });
}

test("the rule applies to the cloud folder only", async () => {
  assert.deepStrictEqual(await messages(BAD[0], "src/lib/elsewhere.ts"), []);
});
