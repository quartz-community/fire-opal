import { describe, expect, it } from "vitest";
import { rust } from "../../src/languages/rust";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./rust-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "rust", grammar: rust, pieces: PIECES, files: corpus("rust"), cases: 10000 });

// Long string, attribute and comment bodies and runs without quotes: the text index (texts of
// 256 characters or more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  'r#"' + "x".repeat(70),
  "#[" + "a".repeat(70),
  '#[a = "' + "s".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "|" + "p".repeat(70),
];

describe("Rust: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x2057);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, rust, "rust");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

describe("Rust: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/rust.md, "Growth"): ours has to stay linear
  growth("rust", {
    "raw strings closing on the next raw string's quote": 'r#""',
    "raw strings without their closing hashes": 'r"#',
    "raw strings with two hashes": 'r##"#"',
    "strings swallowing line comments": '"//',
    "strings and attributes": '"]#[',
    "unclosed strings": '"\\\\',
    "nested comments, never closed": "/*/*/*/*a",
  });
});

// Prism's own rematch cascades (docs/languages/rust.md, "Growth"): a greedy match (a char, a
// string, closure parameters) swallows a token found by an earlier pattern, and the rematch runs
// the earlier patterns over the rest of the text, where they swallow the next token, and so on.
// The engine runs Prism's algorithm step for step, so these stay quadratic: the tokens must be
// Prism's (timings in docs/languages/rust.md, not tested here, where load varies).
const CASCADES = ["'\"", "\"'", "b'\"'", "'ab'\"", '"= |', '= |r#"', '"::|', '*/*/"'];

describe("Rust: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), rust, "rust");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
