import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import ts from "typescript";

// The emulator answers without an index, the live project refuses the query (and with it every returned sample). So
// every query in web/src is read from the syntax tree, and one this test cannot read fails until someone teaches it.

const SRC = fileURLToPath(new URL("../..", import.meta.url));
const EQUALITY = new Set(["==", "in"]);
const RANGE = new Set(["<", "<=", ">", ">=", "!=", "not-in"]);
const NO_INDEX = new Set(["limit", "limitToLast", "startAt", "startAfter", "endAt", "endBefore"]);

async function sources(dir) {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return Promise.all(entries
    .filter((entry) => entry.isFile() && /\.(ts|tsx|js|mjs)$/.test(entry.name) && !/\.(test|check)\.mjs$/.test(entry.name))
    .map(async (entry) => ({ file: join(entry.parentPath, entry.name), text: await readFile(join(entry.parentPath, entry.name), "utf8") })));
}

/** The queries of one file as `{collection, scope, equal, ordered}`; anything unreadable goes into `unreviewed`. */
function queriesOf(file, text, collections, unreviewed) {
  const tree = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
  const names = new Map(); // local name -> firestore export
  const found = [];
  const refuse = (node, why) => unreviewed.push(`${file}:${tree.getLineAndCharacterOfPosition(node.getStart()).line + 1}: ${why}`);
  const literal = (node) => (node && ts.isStringLiteralLike(node) ? node.text : undefined);
  const called = (node) => (ts.isCallExpression(node) && ts.isIdentifier(node.expression) ? names.get(node.expression.text) : undefined);

  function source(node) {
    if (ts.isPropertyAccessExpression(node) && /(^|\.)refs$/.test(node.expression.getText())) {
      const collection = collections.get(node.name.text);
      return collection && { collection, scope: "COLLECTION" };
    }
    const kind = called(node);
    const last = kind && literal(node.arguments.at(-1));
    if (kind === "collection" && last) return { collection: last, scope: "COLLECTION" };
    if (kind === "collectionGroup" && last) return { collection: last, scope: "COLLECTION_GROUP" };
  }

  function read(call) {
    const [from, ...constraints] = call.arguments;
    const target = from && source(from);
    if (!target) return refuse(call, `unknown collection ${from?.getText()}`);
    const equal = new Set();
    const ranges = new Set();
    const orders = new Map();
    for (const constraint of constraints) {
      const kind = called(constraint);
      if (NO_INDEX.has(kind)) continue;
      const [field, second] = kind ? constraint.arguments.map(literal) : [];
      if (kind === "where" && field && EQUALITY.has(second)) equal.add(field);
      else if (kind === "where" && field && RANGE.has(second)) ranges.add(field);
      else if (kind === "orderBy" && field && (constraint.arguments.length === 1 || second === "asc" || second === "desc")) orders.set(field, second === "desc" ? "DESCENDING" : "ASCENDING");
      else return refuse(call, `unreadable constraint ${constraint.getText()}`);
    }
    for (const field of [...ranges].sort()) if (!orders.has(field)) orders.set(field, "ASCENDING");
    const ordered = [...orders].filter(([field]) => !equal.has(field));
    found.push({ ...target, equal: [...equal].sort(), ordered });
  }

  function visit(node) {
    if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && literal(node.moduleSpecifier)?.startsWith("firebase/firestore")) {
      const bindings = ts.isImportDeclaration(node) ? node.importClause?.namedBindings : node.exportClause;
      if (bindings && (ts.isNamedImports(bindings) || ts.isNamedExports(bindings))) {
        for (const item of bindings.elements) {
          const imported = (item.propertyName ?? item.name).text;
          if (ts.isExportDeclaration(node) && ["query", "where", "orderBy"].includes(imported)) refuse(node, `re-exports ${imported}`);
          names.set(item.name.text, imported);
        }
      } else if (!node.importClause?.isTypeOnly) refuse(node, "takes firebase/firestore as a whole");
      return;
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword && literal(node.arguments[0])?.startsWith("firebase/firestore")) refuse(node, "imports firebase/firestore at run time");
    if (called(node) === "query") read(node);
    ts.forEachChild(node, visit);
  }
  visit(tree);
  return found;
}

/** Equality filters alone merge single-field indexes, and one field needs no composite index. */
function indexed({ collection, scope, equal, ordered }, indexes) {
  if (!ordered.length || equal.length + ordered.length < 2) return true;
  const rest = JSON.stringify(ordered);
  return indexes.some((index) => index.collectionGroup === collection && index.queryScope === scope
    && index.fields.length === equal.length + ordered.length
    && JSON.stringify(index.fields.slice(0, equal.length).map((field) => field.fieldPath).sort()) === JSON.stringify(equal)
    && JSON.stringify(index.fields.slice(equal.length).map((field) => [field.fieldPath, field.order])) === rest);
}

/** A field override replaces the automatic single-field indexes a query without a composite one runs on. */
function switchedOff({ collection, scope, equal, ordered }, overrides) {
  return [...equal, ...ordered.map(([field]) => field)].filter((field) => overrides.some((item) => item.collectionGroup === collection && item.fieldPath === field
    && !item.indexes.some((index) => index.order && (index.queryScope ?? "COLLECTION") === scope)));
}

async function audit(dir, { indexes, fieldOverrides = [] }) {
  const files = await sources(dir);
  const refs = await readFile(new URL("./refs.ts", import.meta.url), "utf8");
  const collections = new Map([...refs.matchAll(/(\w+): collection\(db, "users", uid, "(\w+)"\)/g)].map(([, name, id]) => [name, id]));
  const problems = [];
  const queries = files.flatMap(({ file, text }) => queriesOf(file, text, collections, problems));
  for (const item of queries.filter((q) => !q.ordered.length || q.equal.length + q.ordered.length < 2)) {
    for (const field of switchedOff(item, fieldOverrides)) problems.push(`indexes are off: ${item.collection} ${field}`);
  }
  for (const item of queries.filter((q) => !indexed(q, indexes))) {
    problems.push(`missing index: ${item.collection} ${item.equal.map((f) => `${f}==`).join(" ")} ${item.ordered.map((f) => f.join(" ")).join(", ")}`);
  }
  return { queries, problems };
}

const deployed = async () => JSON.parse(await readFile(new URL("../../../../firestore.indexes.json", import.meta.url), "utf8"));

test("every Firestore query in web/src is reviewed and has the index the live project needs", async () => {
  const { queries, problems } = await audit(SRC, await deployed());
  assert.deepEqual(problems, []);
  assert.ok(queries.length >= 4, "the scan stopped finding the queries");
});

test("the check catches a missing index, in any file, and a query it cannot read", async () => {
  const dir = await mkdtemp(join(tmpdir(), "query-indexes-"));
  const problemsOf = async (body, imports = "query, where, orderBy, limit") => {
    await mkdir(join(dir, "deep", "er"), { recursive: true });
    await writeFile(join(dir, "deep", "er", "other.ts"), `import { ${imports} } from "firebase/firestore";\nexport const q = (store: any, extra: any) => ${body};\n`);
    return (await audit(dir, await deployed())).problems;
  };
  try {
    const samples = (constraints) => `query(store.refs.samples, ${constraints})`;
    for (const [name, body] of [
      ["equality and orderBy", samples(`where("account", "==", "a"), orderBy("deadlineAt")`)],
      ["range and orderBy", samples(`where("postedAt", ">=", 1), orderBy("deadlineAt")`)],
      ["two equalities and a range", samples(`where("status", "==", "posted"), where("account", "==", "a"), where("postedAt", ">=", 1)`)],
      ["another direction than the index", samples(`where("account", "==", "a"), orderBy("postedAt", "desc")`)],
      ["another collection", `query(store.refs.devices, where("status", "==", "posted"), where("postedAt", ">=", 1))`],
    ]) {
      assert.match((await problemsOf(body)).join(), /missing index/, name);
    }
    assert.match((await problemsOf(`q(store.refs.samples, where("status", "==", "a"), orderBy("x"))`, "query as q, where, orderBy")).join(), /missing index/, "renamed import");
    assert.match((await problemsOf(`query(store.refs.chunks, where("payload", "==", "a"))`)).join(), /indexes are off/);
    assert.match((await problemsOf(samples("extra"))).join(), /unreadable constraint/);
    assert.match((await problemsOf(`query(extra, limit(1))`)).join(), /unknown collection/);
    assert.deepEqual(await problemsOf(samples(`where("status", "==", "posted"), where("postedAt", "<", 1)`)), []);
    assert.deepEqual(await problemsOf(samples(`where("status", "==", "todo"), where("account", "==", "a"), limit(5)`)), []);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
