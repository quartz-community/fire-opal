import { describe, expect, it } from "vitest";
import { glsl } from "../../src/languages/glsl";
import { GLSL_KEYWORDS } from "../../src/languages/glsl-words";
import { tokenizerFor } from "../../src/languages/index";
import { growth } from "../growth-helper";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./glsl-pieces";
import { oracle } from "./oracle";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "glsl",
  grammar: glsl,
  pieces: PIECES,
  files: corpus("glsl"),
  cases: 10000,
});

// The keyword list is generated from Prism's regex (scripts/glsl-words.ts): each word, and each
// word with a character added, removed or changed, is a whole-word match of the regex exactly
// when it is in the list.
describe("GLSL: the keyword list is Prism's", () => {
  it("every word and its near misses", () => {
    const re = (oracle().languages.glsl as Record<string, unknown>).keyword as RegExp;
    const whole = new RegExp(`^(?:${re.source.slice(2, -2)})$`);
    const set = new Set(GLSL_KEYWORDS);
    const alphabet = "abcdefgilmnorstuvxyACDMRSX0123456789_";
    const candidates = new Set<string>();
    for (const w of GLSL_KEYWORDS) {
      candidates.add(w);
      for (let i = 0; i <= w.length; i++) {
        if (i < w.length) candidates.add(w.slice(0, i) + w.slice(i + 1));
        for (const ch of alphabet) {
          candidates.add(w.slice(0, i) + ch + w.slice(i));
          if (i < w.length) candidates.add(w.slice(0, i) + ch + w.slice(i + 1));
        }
      }
    }
    const wrong = [...candidates].filter((w) => whole.test(w) !== set.has(w));
    expect(wrong).toEqual([]);
  });

  it("each keyword, alone and in context: Prism's tokens", () => {
    for (const w of GLSL_KEYWORDS) {
      for (const text of [w, `${w}(x)`, `a ${w}_ ${w}1 x${w} ${w}.y`, `#define A ${w}\n`]) {
        const r = compareLanguage(text, glsl, "glsl");
        expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }
  });
});

// Long string, char, comment and macro bodies: the text index (texts of 256 characters or more)
// and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "vec3 ".repeat(30),
  '"' + "a".repeat(70),
  '"' + '\\"'.repeat(40),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  "\n#define X " + "uniform vec2 ".repeat(20),
  "struct " + "S".repeat(70),
];

describe("GLSL: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6151);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, glsl, "glsl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b #c …` nests one macro (and its expression, GLSL again) per `#`, as in C.
describe("GLSL: deeply nested macros", () => {
  for (const unit of ["#a ", "#if vec3 "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), glsl, "glsl");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("glsl")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// C's inputs that once grew quadratically (docs/languages/c.md, "Growth"), through GLSL's
// grammar (C's matchers), and GLSL's keywords: linear here, quadratic in Prism or close to it.
describe("GLSL: tokenizing time grows linearly", () => {
  growth("glsl", {
    "attributes without a name": "struct __attribute__((a)) ;",
    "attributes never closed": "enum __attribute__((",
    "block comments in chars": "'/*'",
    "line comments in strings": '"//"',
    "line comments swallowing quotes": '//"\n"',
    "macros with chars holding a comment opener": "\n#a'/*'",
    "macros with strings and comments": '\n#a"/*"*/',
    "macros with a block comment across lines": "\n#a /*/\n*/",
    "a string holding a comment opener, then a char": '"/*"\'',
    "escaped line breaks in a line comment": "// a\\\n",
    "escaped line breaks in a macro": "#define a \\\n",
    keywords: "vec3 ",
    "words that are almost keywords": "mat2x5 ",
    "macros whose expression has keywords": "\n#define T uniform vec3\n",
  });
});

// Prism's own rematch cascades (docs/languages/glsl.md, "Growth"): C's, with GLSL's keywords
// around them. The engine runs Prism's algorithm step for step, so these stay quadratic (Prism
// is as quadratic, or worse): the tokens must be Prism's (no timing asserted).
const CASCADES = [
  '"it\'s"',
  "'\"",
  "\"'",
  '*/*"',
  '"*/*',
  "'/*/'",
  "#a'\"'",
  "#define T vec3 \"'",
  "uniform'\"",
  "\"vec3'",
];

describe("GLSL: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), glsl, "glsl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
