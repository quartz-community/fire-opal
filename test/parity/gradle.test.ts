import { describe, expect, it } from "vitest";
import { gradle } from "../../src/languages/gradle";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./gradle-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gradle",
  grammar: gradle,
  pieces: PIECES,
  files: corpus("gradle"),
  cases: 10000,
});

// Long string, comment and number bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "implementation ".repeat(10),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  '"' + "${a}".repeat(20) + '"',
  '"${' + "a".repeat(70),
  '"""' + "m".repeat(70),
  '"""' + "m\n".repeat(40) + '"""',
  '"""' + '"" '.repeat(30) + '"""',
  '"""' + "$x ".repeat(30),
  "'''" + "m".repeat(70),
  "'''" + "m\n".repeat(40) + "'''",
  "'" + "a".repeat(70),
  "'" + "\\'".repeat(40),
  "/" + "a".repeat(70),
  "/" + "\\/".repeat(40) + "/",
  "$/" + "a".repeat(70),
  "$/" + "a\n".repeat(40) + "/$",
  "$/" + "$/".repeat(40),
  "#!" + "a".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "1".repeat(70),
  "0x" + "f".repeat(70),
  "0x1." + "f-".repeat(35),
];

describe("Gradle: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x6772);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, gradle, "gradle");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/gradle.md, "Growth"): a dollar-slashy string that never closes, whose body scan
// from each `$/` runs to the end of the text (memoized, in Groovy's matcher).
describe("Gradle: tokenizing time grows linearly", () => {
  growth("gradle", {
    "unclosed dollar-slashy strings": "$/",
    "unclosed dollar-slashy strings with text": "$/a",
    "dollar-slashy openers and escaped slashes": "$/$/",
    "unclosed dollar-slashy strings over lines": "$/\n",
  });
});

// Prism's own rematch cascades, as in Groovy (docs/languages/gradle.md, "Growth"): the engine runs
// Prism's algorithm step for step, so these stay quadratic; the tokens must be Prism's. No timing
// test (load varies).
const CASCADES = [
  `'"'`,
  `*/'\\`,
  `('/*'/=`,
  `/* c */`,
  `/*/`,
  `$'"`,
  `$'''/`,
  `"""'`,
  `'''"""'`,
  `'$/`,
  `*/''''`,
  `"'`,
  `'''"`,
  `'/`,
  `/'`,
  `$/'`,
  `/$'`,
  `$/'''`,
];

describe("Gradle: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), gradle, "gradle");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
