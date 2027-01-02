import assert from "node:assert/strict";
import { globSync, readFileSync } from "node:fs";
import { test } from "node:test";

const root = new URL("../", import.meta.url);
const read = (pattern) => globSync(pattern, { cwd: root }).map((name) => [name, readFileSync(new URL(name.replaceAll("\\", "/"), root), "utf8")]);
const sheets = read("**/*.css").map(([name, css]) => [name, css.replace(/\/\*[\s\S]*?\*\//g, "")]);

test("every corner is a --radius step, a circle, square or inherited", () => {
  const raw = [];
  for (const [name, css] of sheets)
    for (const [, value] of css.matchAll(/border(?:-\w+-\w+)?-radius:\s*([^;}]+)/g))
      if (value.replace(/calc\(var\(--radius-[\w-]+\) [-+] \dpx\)|var\(--radius-[\w-]+\)/g, "").replace(/\b(?:0|50%|inherit)(?![\w.])/g, "").trim()) raw.push(`${name}: ${value.trim()}`);
  assert.deepEqual(raw, []);
});

test("spacing in px sits on the 2 px grid", () => {
  const off = [];
  for (const [name, css] of sheets)
    for (const [, prop, value] of css.matchAll(/(?<![\w-])((?:row-|column-)?gap|(?:padding|margin)(?:-\w+)*):\s*([^;}]+)/g))
      for (const [, n] of value.matchAll(/(?<![\w.-])([\d.]+)px/g)) if (Number(n) % 2 && Number(n) > 1) off.push(`${name}: ${prop}: ${value.trim()}`);
  assert.deepEqual(off, []);
});

test("icons are drawn at 14, 16, 18, 20, 24 or 28 px", () => {
  const odd = read("**/*.tsx").flatMap(([name, code]) => [...code.matchAll(/<[A-Z]\w*\b[^>]*?\bsize=\{(\d+)\}/g)].filter(([, n]) => ![14, 16, 18, 20, 24, 28].includes(Number(n))).map(([tag]) => `${name}: ${tag.slice(0, 80)}`));
  assert.deepEqual(odd, []);
});
