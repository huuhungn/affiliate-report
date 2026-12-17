import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

// Account codes contain "." (SARAH.REIGN) and Firestore reads a dotted string as a map path, so every field write goes
// through src/lib/cloud/write.ts, which builds `new FieldPath(...segments)` itself. Nothing else may import the SDK's
// writers or FieldPath, so no caller can pass the SDK a string path (batch and transaction objects are wrapped there too).
const WRITERS = ["updateDoc", "setDoc", "writeBatch", "runTransaction", "FieldPath"];
const MESSAGE = "Write Firestore fields through src/lib/cloud/write.ts: it builds FieldPath from segments, and a dotted string splits account codes like SARAH.REIGN.";
const SDK = ["firebase/firestore", "firebase/firestore/lite", "@firebase/firestore", "@firebase/firestore/lite"];
const restrictedImports = [
  "error",
  {
    paths: SDK.map((name) => ({ name, importNames: WRITERS, message: MESSAGE })),
    patterns: [{ group: ["firebase/firestore/*", "@firebase/firestore/*"], importNames: WRITERS, message: MESSAGE }],
  },
];
// A dynamic import or require of the SDK would get past the static rule.
const restrictedSyntax = [
  "error",
  ...SDK.flatMap((name) => [
    { selector: `ImportExpression[source.value='${name}']`, message: MESSAGE },
    { selector: `CallExpression[callee.name='require'][arguments.0.value='${name}']`, message: MESSAGE },
  ]),
];

const eslintConfig = defineConfig([
  ...nextVitals,
  ...nextTs,
  {
    files: ["src/**/*.{ts,tsx,js,jsx,mjs}"],
    ignores: ["src/lib/cloud/write.ts", "src/**/*.test.mjs"],
    rules: { "no-restricted-imports": restrictedImports, "no-restricted-syntax": restrictedSyntax },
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
