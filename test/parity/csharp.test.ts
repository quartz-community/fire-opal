import { describe, expect, it } from "vitest";
import { csharp, KEYWORD_KINDS } from "../../src/languages/csharp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./csharp-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "csharp",
  grammar: csharp,
  pieces: PIECES,
  files: corpus("csharp"),
  cases: 10000,
});

describe("C#: the keyword lists are prism-csharp.js's", () => {
  it("they rebuild the keyword regex", () => {
    const k = KEYWORD_KINDS;
    const words = `${k.type} ${k.typeDeclaration} ${k.contextual} ${k.other}`;
    const source = `\\b(?:${words.trim().replace(/ /g, "|")})\\b`;
    const theirs = (oracle().languages.csharp as Record<string, unknown>).keyword as RegExp;
    expect(source).toBe(theirs.source);
  });
});

// Long bodies and long chains: the text index (texts of 256 characters or more) and memoized
// scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "a . ".repeat(40),
  "a<b> . ".repeat(30),
  "A.".repeat(40) + "B x;",
  "int" + "[]".repeat(40) + " x;",
  "int" + "?[]".repeat(40) + "? x;",
  "(" + "a, ".repeat(40) + "b) x;",
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '@"' + 'a""'.repeat(40),
  '@"' + "a\n".repeat(40) + '"',
  '$"' + "{a}".repeat(30),
  '$"' + "{a}".repeat(30) + '"',
  '$@"' + 'a""'.repeat(40),
  '$@"' + "{a}\n".repeat(30) + '"',
  "'" + "a".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "///" + " <a>".repeat(30) + "\n",
  "[Foo(" + "a, ".repeat(40) + ")]",
  "[" + "A, ".repeat(40) + "B]",
  "class A : " + "B, ".repeat(40) + "C {",
  "class A : " + "B, ".repeat(40),
  "typeof(" + "a ".repeat(40) + ")",
  "\n#region " + "r".repeat(80) + "\n",
  "1".repeat(70),
  "1_".repeat(40) + "x",
  "0x" + "f".repeat(70),
  // chains whose later segments start with keywords (an identifier can't start with one, but
  // can go on with one: the memoized segments must not carry the keyword check)
  "a.class.".repeat(20) + "b x;",
  "a.int.".repeat(20) + "b Foo()",
  "x.".repeat(10) + "this.".repeat(30) + "y z;",
  "@a.".repeat(30) + "b c;",
  "a<b>.".repeat(30) + "c d =",
  "int " + "a.".repeat(70) + "b()",
  '$"{' + "(a ".repeat(40),
  '$@"{' + "a // c ".repeat(20),
  "[Foo(" + "a // c ".repeat(20) + ")]",
];

describe("C#: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc5);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, csharp, "csharp");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

describe("C#: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/csharp.md, "Growth"): ours has to stay linear
  growth("csharp", {
    "unclosed interpolations": '$"{',
    "interpolations holding strings and block comments": '$"{"/*',
    "attribute arguments with a line comment and no line break": "[Foo(a // c)]",
    "verbatim interpolations with a line comment": '$@"{a // c}"',
    "chains of names": "a.",
    "chains of names with spaces": "a . ",
    "chains of generic names": "a<b>.",
    "chains of names and keywords": "a.int.",
    "strings swallowing block comments": '"/*',
    "strings swallowing line comments": '"//',
    "strings and attributes": '[A]"/*',
  });
});

// Repeated mixes of greedy openers (strings, verbatim and interpolated strings, chars, comments,
// attributes): where Prism's rematches cascade. The tokens must be Prism's.
const CASCADES = [
  "\"'",
  "'\"",
  "$\"'",
  "@\"'",
  '"//',
  '$@"//',
  '[A]"/*',
  '$"{"/*',
  '@"""/*',
  '"@"',
  '$""',
  '"$@"',
  '[A("/*',
  "'\"/*",
  '$"{"}"/*',
  '[Foo]"//',
  '"/*',
  '$"/*',
  '///"/*',
  '"///',
  "[A]'",
  '$@"a""',
  "$@\"{'",
  "a.class.",
];

describe("C#: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), csharp, "csharp");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
