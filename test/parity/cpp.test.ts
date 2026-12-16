import { describe, expect, it } from "vitest";
import { cpp } from "../../src/languages/cpp";
import { tokenizerFor } from "../../src/languages/index";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./cpp-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "cpp", grammar: cpp, pieces: PIECES, files: corpus("cpp"), cases: 10000 });

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than 64
// steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  "'" + "\\'".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c\\\n".repeat(80),
  "\n#define X " + "d\\\n".repeat(80),
  'R"(' + "r".repeat(80),
  'R"x(' + ")x".repeat(40),
  "class A : " + "b ".repeat(80),
  "class A : " + "b\n".repeat(80) + "{",
  "f<" + "a, ".repeat(40),
  "A<" + "<b> ".repeat(40),
  "import " + "a . ".repeat(40),
  "1'" + "0".repeat(70),
];

describe("C++: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xc0de);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, cpp, "cpp");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b #c …` nests one macro (and its expression, C++ again) per `#`, as in C.
describe("C++: deeply nested macros", () => {
  for (const unit of ["#a ", "#if #b(x) "]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), cpp, "cpp");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("cpp")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/cpp.md, "Growth").
describe("C++: tokenizing time grows linearly", () => {
  growth("cpp", {
    // each unclosed raw string looks for its close to the end of the text (by lookup here)
    "unclosed raw strings": 'R"(',
    "unclosed raw strings with a delimiter and a quote": 'R"x("',
    "raw strings after a quote": '"R"(',
    "raw strings holding comment openers": 'R"(/*',
    "raw strings with other delimiters": 'R"(R"x(',
    "raw strings holding a line comment": 'R"(//)"',
    // each base clause's runs reach to the end of the text (memoized here)
    "base clauses without an end": "class a : ",
    "base clauses with a line comment": "class a : //",
    "base clauses with a block comment": "class a : b /*",
    "base clauses with raw strings": 'class a : R"(',
    // template arguments never closed
    "generic functions never closed": "f<",
  });
});

// Prism's own rematch cascades (docs/languages/cpp.md, "Growth"): a greedy match swallows a token
// found before it that reaches into the next unit, the rematch finds a new one from the swallowed
// one's rest, and so on. C's char/string cascades, and chars against C++'s numbers (greedy, with
// `'` digit separators). The engine runs Prism's algorithm step for step, so these stay
// quadratic (Prism is worse): the tokens must be Prism's.
const CASCADES = [
  "a'\"",
  "R\"('",
  "'R\"(",
  '"\'R"(',
  "a'R\"(",
  "1E'5",
  "1'\"",
  "::f(1'000",
  ")--\"0b'1",
  '"it\'s"',
  "#define F (x)'\"'",
];

describe("C++: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), cpp, "cpp");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
