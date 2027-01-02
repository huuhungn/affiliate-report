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
      if (value.replace(/calc\(var\(--radius-(?:xs|sm|control|panel|pill)\) [-+] \dpx\)|var\(--radius-(?:xs|sm|control|panel|pill)\)/g, "").replace(/\b(?:0|50%|inherit)(?![\w.])/g, "").trim()) raw.push(`${name}: ${value.trim()}`);
  for (const [name, code] of read("**/*.tsx"))
    for (const [, value] of code.matchAll(/borderRadius:\s*([^,}\n]+)/g)) if (!/^"var\(--radius-(?:xs|sm|control|panel|pill)\)"$/.test(value.trim())) raw.push(`${name}: ${value.trim()}`);
  assert.deepEqual(raw, []);
});

test("spacing in px and rem sits on the 2 px grid", () => {
  const off = [];
  for (const [name, css] of sheets)
    for (const [, prop, value] of css.matchAll(/(?<![\w-])((?:row-|column-)?gap|(?:padding|margin)(?:-\w+)*):\s*([^;}]+)/g))
      for (const [, n, unit] of value.matchAll(/(?<![\w.-])([\d.]+)(px|rem)/g)) if ((Number(n) * (unit === "rem" ? 16 : 1)) % 2 && !(unit === "px" && n === "1")) off.push(`${name}: ${prop}: ${value.trim()}`);
  assert.deepEqual(off, []);
});

test("icons are drawn at 14, 16, 18, 20, 24 or 28 px", () => {
  const odd = read("**/*.tsx").flatMap(([name, code]) => [...code.matchAll(/\bsize=\{([^}]*)\}/g)].filter(([, value]) => (value.match(/\d+/g) ?? []).some((n) => ![14, 16, 18, 20, 24, 28].includes(Number(n)))).map(([size]) => `${name}: ${size}`));
  assert.deepEqual(odd, []);
});

test("the calendar counts its weeks with the gap its styles draw", () => {
  const [[, code]] = read("components/commission-calendar.tsx"), [[, css]] = read("components/commission-calendar.module.css");
  const gap = code.match(/const GAP = (\d+);/)[1];
  assert.equal(css.match(/column-gap: (\d+)px/)[1], gap);
  assert.equal(css.match(/\.grid \{[^}]*?\bgap: (\d+)px/)[1], gap);
});
