import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages/index";
import { hlsl } from "../../src/languages/hlsl";
import { HLSL_CLASS_NAMES, HLSL_KEYWORDS, HLSL_TYPES } from "../../src/languages/hlsl-words";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { expandWords } from "./hlsl-expand-words";
import { PIECES } from "./hlsl-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({ prism: "hlsl", grammar: hlsl, pieces: PIECES, files: corpus("hlsl"), cases: 10000 });

// The word lists are the words of Prism's regexes, all of them, in order.
describe("HLSL: word lists are Prism's", () => {
  const g = (oracle() as unknown as { languages: Record<string, Record<string, RegExp[]>> })
    .languages.hlsl!;
  it("class names", () =>
    expect(HLSL_CLASS_NAMES).toEqual(expandWords(g["class-name"]![1]!.source)));
  it("keywords", () => expect(HLSL_KEYWORDS).toEqual(expandWords(g.keyword![0]!.source)));
  it("types", () => expect(HLSL_TYPES).toEqual(expandWords(g.keyword![1]!.source)));
});

// Long string, char, comment and macro bodies: the text index (texts of 256 characters or more)
// and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a".repeat(70) + '"',
  '"' + '\\"'.repeat(40),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  "\n#if " + "a /* b */ ".repeat(80),
  "struct __attribute__((" + ")) ;".repeat(30),
  "1".repeat(70),
  "0x" + "f".repeat(70),
  "float4x4 ".repeat(30),
];

describe("HLSL: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x4c51);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, hlsl, "hlsl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b #c …` nests one macro (and its expression, HLSL again) per `#`, as in C.
describe("HLSL: deeply nested macros", () => {
  for (const unit of ["#a ", "#if float4 "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), hlsl, "hlsl");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("hlsl")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically (or could, through a scan to the end of the
// text per match) and ours must stay linear (docs/languages/hlsl.md, "Growth").
describe("HLSL: tokenizing time grows linearly", () => {
  growth("hlsl", {
    "attributes without a name": "struct __attribute__((a)) ;",
    "attributes never closed": "enum __attribute__((",
    "block comments in chars": "'/*'",
    "line comments in strings": '"//"',
    "line comments swallowing quotes": '//"\n"',
    "macros with strings and comments": '\n#a"/*"*/',
    "escaped line breaks in a line comment": "// a\\\n",
    "escaped line breaks in a macro": "#define a \\\n",
    // HLSL's own patterns: whole words by set lookup, numbers that back off
    "resource types": "Texture2D ",
    "vector types and near misses": "float4x4 float4x5 ",
    "numbers backing off": "1.5x .5e3x 0x1fg ",
    booleans: "true;",
  });
});

// Prism's own rematch cascades (C's, docs/languages/c.md and hlsl.md, "Growth"): the engine runs
// Prism's algorithm step for step, so these stay quadratic (Prism is as quadratic, or worse): the
// tokens must be Prism's.
const CASCADES = [
  '"it\'s"',
  "'\"",
  "\"'",
  '*/*"',
  '"*/*',
  "#a'\"'",
  "true'\"",
  '"it\'s"InputPatch',
];

describe("HLSL: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), hlsl, "hlsl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
