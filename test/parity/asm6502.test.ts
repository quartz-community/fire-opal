import { describe, expect, it } from "vitest";
import { asm6502 } from "../../src/languages/asm6502";
import { growth } from "../growth-helper";
import { PIECES } from "./asm6502-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "asm6502",
  grammar: asm6502,
  pieces: PIECES,
  files: corpus("asm6502"),
  cases: 10000,
});

// Long string bodies: the text index (texts of 256 characters or more) and memoized scans (more
// than 64 steps) only exist on long texts, and the three quote kinds' scans must each pass 64
// steps over the same positions to show that their memos are kept apart (an unclosed string of
// one kind, then a closed one of another: both scans long).
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(70),
  "a ".repeat(40),
  '"' + "a".repeat(70),
  "'" + "a".repeat(70),
  "`" + "a".repeat(70),
  '"' + "\\'".repeat(40),
  "'" + '\\"'.repeat(40),
  "`" + "\\`".repeat(40),
  '"' + "a'".repeat(40),
  "'" + "a`".repeat(40),
  "`" + 'a"'.repeat(40),
  ";" + "c".repeat(70) + "\n",
];

describe("asm6502: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6502);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, asm6502, "asm6502");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);

  it("an unclosed string of one kind over a closed one of another", () => {
    for (const [a, b] of [
      ['"', "'"],
      ["'", "`"],
      ["`", '"'],
      ["'", '"'],
    ]) {
      const text =
        a + "x".repeat(100) + b + "a".repeat(100) + b + "y".repeat(100) + "\n" + a + "z" + a;
      const r = compareLanguage(text, asm6502, "asm6502");
      expect(r.ours).toBe(r.theirs);
    }
  });
});

describe("asm6502: tokenizing time grows linearly", () => {
  growth("asm6502", {
    // each `"` of one line starts a string that fails at the line's end: the body scan is
    // memoized on the whole text, one escape at a time (Prism is quadratic here)
    "quotes and backslashes": '"\\',
    "three kinds of quotes and a backslash": "\"'`\\",
    "escaped quotes": '"\\"',
  });
});
