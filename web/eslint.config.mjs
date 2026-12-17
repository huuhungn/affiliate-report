import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Account codes contain "." (SARAH.REIGN) and Firestore reads a dotted string as a map path, so the cloud store builds
// every field path with `new FieldPath(...segments)` (see src/lib/cloud/field-paths.ts). A string or template literal
// in a field-path position of updateDoc / .update, a dotted or computed key of the update map and a string in
// `mergeFields` are all refused there.
const dotted = "/\\./";
const FIELD_PATH_MESSAGE = "Use new FieldPath(...segments) for a Firestore field path: account codes contain dots, so a string path splits them.";
const fieldPathSelectors = [
  ...[1, 3, 5, 7].flatMap((index) => [
    `CallExpression[callee.name='updateDoc'][arguments.${index}.value=${dotted}]`,
    `CallExpression[callee.name='updateDoc'][arguments.${index}.type='TemplateLiteral']`,
  ]),
  `CallExpression[callee.name='updateDoc'] > ObjectExpression > Property[key.value=${dotted}]`,
  "CallExpression[callee.name='updateDoc'] > ObjectExpression > Property[computed=true]",
  `CallExpression[callee.property.name='update'] > Literal[value=${dotted}]`,
  "CallExpression[callee.property.name='update'] > TemplateLiteral",
  `Property[key.name='mergeFields'] > ArrayExpression > Literal[value=${dotted}]`,
  "Property[key.name='mergeFields'] > ArrayExpression > TemplateLiteral",
].map((selector) => ({ selector, message: FIELD_PATH_MESSAGE }));

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/lib/cloud/**/*.{ts,tsx,mjs}"],
    rules: { "no-restricted-syntax": ["error", ...fieldPathSelectors] },
  },
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "build/**",
    "next-env.d.ts",
  ]),
]);

export default eslintConfig;
