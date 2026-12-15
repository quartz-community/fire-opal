import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import type { Pattern } from "../../src/core/grammar";
import { json } from "../../src/languages/json";
import { compareLanguage, comparePattern, randomText, rng } from "./fuzz";

// Pieces that reach every branch of the JSON patterns: quotes and escapes, line terminators,
// number parts, comment delimiters, keywords and the characters around \b.
const PIECES = [
  "{",
  "}",
  "[",
  "]",
  ",",
  ":",
  '"',
  "\\",
  '\\"',
  "\\\\",
  " ",
  "\t",
  "\n",
  "\r",
  "\r\n",
  "\u2028",
  "\u00a0",
  "-",
  "+",
  ".",
  "e",
  "E",
  "0",
  "1",
  "42",
  "3.5",
  "1e9",
  "true",
  "false",
  "null",
  "//",
  "/*",
  "*/",
  "*",
  "/",
  "a",
  "_",
  "x",
  "é",
  '"k":',
  '"v"',
];

const CASES = 20000;

describe("json: each matcher finds what its Prism regex finds", () => {
  for (const [type, value] of Object.entries(json)) {
    const patterns = (Array.isArray(value) ? value : [value]) as Pattern[];
    patterns.forEach((pattern, j) => {
      it(`${type}[${j}]`, () => {
        const random = rng(0x5eed + j);
        for (let n = 0; n < CASES; n++) {
          const text = randomText(random, PIECES, 12);
          const from = Math.floor(random() * (text.length + 1));
          const r = comparePattern(pattern, "json", type, j, text, from);
          if (!r.same) expect({ text, from, ours: r.mine }).toEqual({ text, from, ours: r.theirs });
        }
      });
    });
  }
});

describe("json: tokens are Obsidian's", () => {
  it("on random input", () => {
    const random = rng(42);
    for (let n = 0; n < CASES; n++) {
      const text = randomText(random, PIECES, 24);
      const r = compareLanguage(text, json, "json");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });

  it("on real JSON files", () => {
    const dir = path.join(import.meta.dirname, "../../node_modules");
    const files = fs
      .readdirSync(dir)
      .map((name) => path.join(dir, name, "package.json"))
      .filter((f) => fs.existsSync(f));
    expect(files.length).toBeGreaterThan(50);
    for (const f of files) {
      const r = compareLanguage(fs.readFileSync(f, "utf8"), json, "json");
      if (!r.same) expect({ f, tokens: r.ours }).toEqual({ f, tokens: r.theirs });
    }
  });
});
