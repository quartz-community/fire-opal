import { describe, expect, it } from "vitest";
import { java } from "../../src/languages/java";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./java-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "java", grammar: java, pieces: PIECES, files: corpus("java"), cases: 10000 });

// Long bodies and long chains of names: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "a . ".repeat(40),
  "AB . ".repeat(40),
  "Ab . ".repeat(30),
  "a.".repeat(40) + "B.".repeat(40),
  "a . ".repeat(20) + "Ab . ".repeat(20) + "CD . ".repeat(20),
  // a chain of lowercase segments longer than 64 (memoized) going on with capitals
  "new " + "a.".repeat(70) + "AB.".repeat(10) + "1",
  "import " + "a.".repeat(70) + "B.".repeat(5) + "C;",
  "class " + "a . ".repeat(70) + "AB . ".repeat(70) + "x",
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"""\n' + 'x"'.repeat(40),
  '"""\n' + "x".repeat(70) + '"""',
  "'" + "a".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "/**" + " *\n".repeat(40),
  "/** {@code " + "x ".repeat(40),
  "/** {@code " + "x { y } ".repeat(20) + "}",
  "/** <pre>" + "x\n * ".repeat(30),
  "*\n".repeat(40),
  "* ".repeat(40),
  "{@code " + "{a} ".repeat(30),
];

describe("Java: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x1a7a);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, java, "java");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

describe("Java: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/java.md, "Growth"): ours has to stay linear
  growth("java", {
    "strings swallowing block comments": '"/*',
    "strings swallowing line comments": '"//',
    "strings and chars": "\"'",
    "chars swallowing block comments": "'/*",
    "chars swallowing line comments": "'//",
    "names separated by spaced dots": "a . ",
    "capitals separated by spaced dots": "AB . ",
    "a long word of numbers": "3d",
    "unclosed <pre> sections in a doc comment": "/**<pre>x",
    "unclosed <code> sections in a doc comment": "/** <code>x ",
    "unclosed {@code} sections in a doc comment": "/**{@code a {@code b} ",
  });
});

// Prism's own rematch cascade (docs/languages/java.md, "Growth"): a string swallows the text
// block found before it, and the rematch finds the next text block, which the next string
// swallows, and so on. The engine runs Prism's algorithm step for step, so these stay quadratic:
// the tokens must be Prism's (timings in docs/languages/java.md, not tested here).
// A doc comment (not greedy) in the cascade runs to the end of the text, so its javadoc is
// tokenized again at each step: quadratic in Prism too.
const CASCADES = [
  '"""\n"',
  '"""\n\'"',
  '"\'"""\n',
  '"""\n"\'',
  '"""\n"/**',
  '"""\n"/**{@code a ',
  '"""\n"/** @see Ab.',
  '"/**"""\n',
  '"""\n"/** <pre>x',
  '"""\r\n"',
];

describe("Java: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), java, "java");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
