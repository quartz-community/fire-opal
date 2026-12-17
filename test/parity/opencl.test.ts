import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages/index";
import { opencl } from "../../src/languages/opencl";
import {
  OPENCL_BUILTIN_TYPES,
  OPENCL_KERNEL_CONSTANTS,
  OPENCL_KEYWORDS,
} from "../../src/languages/opencl-words";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./opencl-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "opencl",
  grammar: opencl,
  pieces: PIECES,
  files: corpus("opencl"),
  cases: 10000,
});

// The word lists are generated from Prism's regexes (scripts/opencl-words.ts): each word, and each
// word with a character added, removed or changed, is a whole-word match of the regex exactly
// when it is in the list.
describe("OpenCL: the word lists are Prism's", () => {
  const g = oracle().languages.opencl as Record<string, unknown>;
  const lists: Array<[string, readonly string[]]> = [
    ["builtin-type", OPENCL_BUILTIN_TYPES],
    ["keyword", OPENCL_KEYWORDS],
    ["constant-opencl-kernel", OPENCL_KERNEL_CONSTANTS],
  ];
  for (const [type, list] of lists) {
    it(`${type}: every word and its near misses`, () => {
      const p = g[type];
      const re = (p instanceof RegExp ? p : (p as { pattern: RegExp }).pattern) as RegExp;
      const whole = new RegExp(`^(?:${re.source.slice(2, -2)})$`);
      const set = new Set(list);
      const alphabet = new Set("_0123456789x");
      for (const w of list) for (const ch of w) alphabet.add(ch);
      const candidates = new Set<string>();
      for (const w of list) {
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
  }

  it("each word, alone and in context: Prism's tokens", () => {
    for (const [, list] of lists) {
      for (const w of list) {
        for (const text of [w, `${w}(x)`, `a ${w}_ ${w}1 x${w} ${w}.y`, `#define A ${w}\n`]) {
          const r = compareLanguage(text, opencl, "opencl");
          expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
        }
      }
    }
  });
});

// Long string, char, comment and macro bodies: the text index (texts of 256 characters or more)
// and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "float4 ".repeat(30),
  "CL_RGBA ".repeat(20),
  '"' + "a".repeat(70),
  '"' + "a".repeat(70) + '"',
  '"' + '\\"'.repeat(40),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  "\n#define X " + "__global float4 ".repeat(20),
  "\n#if " + "a /* b */ ".repeat(80),
  "struct __attribute__((" + ")) ;".repeat(30),
  "struct " + "S".repeat(70),
  "1".repeat(70) + "h",
  "0x" + "f".repeat(70),
];

describe("OpenCL: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x0c1);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, opencl, "opencl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b #c …` nests one macro (and its expression, OpenCL again) per `#`, as in C.
describe("OpenCL: deeply nested macros", () => {
  for (const unit of ["#a ", "#if float4 "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), opencl, "opencl");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("opencl")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically (or could, through a scan to the end of the
// text per match) and ours must stay linear (docs/languages/opencl.md, "Growth").
describe("OpenCL: tokenizing time grows linearly", () => {
  growth("opencl", {
    "attributes without a name": "struct __attribute__((a)) ;",
    "attributes never closed": "enum __attribute__((",
    "block comments in chars": "'/*'",
    "line comments in strings": '"//"',
    "line comments swallowing quotes": '//"\n"',
    "macros with strings and comments": '\n#a"/*"*/',
    "escaped line breaks in a line comment": "// a\\\n",
    "escaped line breaks in a macro": "#define a \\\n",
    // OpenCL's own patterns: whole words by set lookup, numbers with `h`
    keywords: "__kernel float4 ",
    "builtin types": "image2d_array_msaa_depth_t ",
    "kernel constants": "CL_RGBA CLK_LOCAL_MEM_FENCE ",
    "words that are almost keywords": "float5x4 CL_y ",
    numbers: "1.5h 0x1p3h .5e3fx ",
    booleans: "true;",
    "macros whose expression has keywords": "\n#define T __global float4\n",
  });
});

// Prism's own rematch cascades (C's, docs/languages/c.md and opencl.md, "Growth"): the engine
// runs Prism's algorithm step for step, so these stay quadratic (Prism is as quadratic, or
// worse): the tokens must be Prism's (no timing asserted).
const CASCADES = [
  '"it\'s"',
  "'\"",
  "\"'",
  '*/*"',
  '"*/*',
  "'/*/'",
  "#a'\"'",
  "#define T float4 \"'",
  "__kernel'\"",
  "\"CL_RGBA'",
  "1.5h\"'",
  "\"\\\n'",
];

describe("OpenCL: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), opencl, "opencl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
