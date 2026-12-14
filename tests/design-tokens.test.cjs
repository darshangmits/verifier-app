/* eslint-disable @typescript-eslint/no-require-imports */
// Keeps app code on the design tokens in src/app/globals.css. Components in
// src/components/ui come from shadcn and are left as generated.
const test = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "src");
const SCANNED = [path.join(ROOT, "app"), path.join(ROOT, "components", "app"), path.join(ROOT, "components", "auth")];

function files(dir) {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => {
    const p = path.join(dir, e.name);
    return e.isDirectory() ? files(p) : /\.tsx?$/.test(e.name) ? [p] : [];
  });
}

function offenders(pattern) {
  const found = [];
  for (const file of SCANNED.flatMap(files)) {
    fs.readFileSync(file, "utf8").split(/\r?\n/).forEach((line, i) => {
      for (const m of line.matchAll(pattern)) found.push(`${path.relative(ROOT, file)}:${i + 1} ${m[0]}`);
    });
  }
  return found;
}

test("no made-up font sizes: use text-2xs, text-xs, text-sm…", () => {
  assert.deepEqual(offenders(/\btext-\[\d+(\.\d+)?(px|rem)\]/g), []);
});

test("no raw Tailwind palette colours: use primary, safe, risky, invalid, unknown, warning…", () => {
  const palette = "red|orange|amber|yellow|lime|green|emerald|teal|cyan|sky|blue|indigo|violet|purple|fuchsia|pink|rose|slate|gray|zinc|neutral|stone";
  assert.deepEqual(offenders(new RegExp(`\\b(bg|text|border|ring|fill|stroke|outline|from|to|via|decoration)-(${palette})-\\d{2,3}\\b`, "g")), []);
});

test("result colours go through their utilities (text-safe, bg-risky…), not var(--st-…)", () => {
  assert.deepEqual(offenders(/var\(--st-[a-z-]+\)/g), []);
});
