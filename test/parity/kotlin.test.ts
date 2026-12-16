import { describe, expect, it } from "vitest";
import { kotlin } from "../../src/languages/kotlin";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./kotlin-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "kotlin",
  grammar: kotlin,
  pieces: PIECES,
  files: corpus("kotlin"),
  cases: 10000,
});

// Long string, char, annotation and comment bodies: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  '"' + "${a}".repeat(20) + '"',
  '"${' + "a".repeat(70),
  '"""' + "m".repeat(70),
  '"""' + "m\n".repeat(40) + '"""',
  '"""' + '"" '.repeat(30) + '"""',
  '"""' + "$x ".repeat(30),
  '"""}${',
  '}${"""',
  '"' + "${a}".repeat(20),
  '"""' + "${a}".repeat(20),
  "@[" + "a".repeat(70),
  "`" + "f".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Kotlin: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6b);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, kotlin, "kotlin");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/kotlin.md, "Growth").
describe("Kotlin: tokenizing time grows linearly", () => {
  growth("kotlin", {
    // a backticked function name swallows the comment that starts inside it, and the rematch
    // runs the comment patterns over the rest of the text (by lookup here)
    "backticked calls opening a block comment, unclosed": "`/*`(",
    "backticked calls holding a line comment": "`//`(",
    "backticked block functions opening a block comment": ".`/*`{",
    "block comments and backticked calls overlapping": "/*`(*/`(",
    "backticked calls and block comments overlapping": "`(/*`(*/",
    // a quote opening a string that never closes, then an apostrophe
    "quotes and apostrophes": "\"'",
    // an annotation's `[` that never closes
    "unclosed annotation brackets": "@[",
    // the `""` of each `"""` is a single-line string, and each leaves a new fragment, from whose
    // next quote the string scan fails only at the last `${` (memoized on the whole text)
    "triple quotes and unclosed interpolations": '"""}${',
    "unclosed interpolations and triple quotes": '}${"""',
  });
});

// Prism's own rematch cascades (docs/languages/kotlin.md, "Growth"): a greedy match (a
// backticked function name, a line comment) swallows a block comment that ends inside the next
// unit, the rematch finds a token from the swallowed one's rest that reaches into the unit after,
// and so on to the end of the text. The engine runs Prism's algorithm step for step, so these
// stay quadratic (as in Prism): the tokens must be Prism's. No timing test (load varies).
const CASCADES = ["`/*/`(", "`//*/\n", "`//*/`(", ".`/*/`{", "`/*/(`(", "*/\n//", "//*/\n"];

describe("Kotlin: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), kotlin, "kotlin");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
