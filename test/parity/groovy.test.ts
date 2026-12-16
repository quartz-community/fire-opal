import { describe, expect, it } from "vitest";
import { Token } from "../../src/core/token";
import { tokenizerFor } from "../../src/languages";
import { groovy } from "../../src/languages/groovy";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./groovy-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "groovy",
  grammar: groovy,
  pieces: PIECES,
  files: corpus("groovy"),
  cases: 10000,
});

// Long string, comment and number bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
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

describe("Groovy: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x67);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, groovy, "groovy");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/groovy.md, "Growth"): a dollar-slashy string that never closes, whose body scan
// from each `$/` runs to the end of the text (memoized here).
describe("Groovy: tokenizing time grows linearly", () => {
  growth("groovy", {
    "unclosed dollar-slashy strings": "$/",
    "unclosed dollar-slashy strings with text": "$/a",
    "dollar-slashy openers and escaped slashes": "$/$/",
    "unclosed dollar-slashy strings over lines": "$/\n",
  });
});

// Prism's own rematch cascades (docs/languages/groovy.md, "Growth"): a greedy match (a
// single-quoted string, a line comment) swallows a token that ends inside the next unit, the
// rematch finds a token from the swallowed one's rest that reaches into the unit after, and so on
// to the end of the text. The engine runs Prism's algorithm step for step (the same number of
// matcher calls as Prism's regex calls), so these stay quadratic: the tokens must be Prism's. No
// timing test (load varies).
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
];

describe("Groovy: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), groovy, "groovy");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// Memory in those cascades: every `"…"` / `/…/` token (`interpolation-string`, which has an inside
// grammar) waits in the engine's map of pending insides until the end. The cascade makes about
// n²/4 of them and swallows nearly all; a swallowed one has to leave the map, or memory grows with
// the square of the text (`'"'` at 26k characters: about 3 GB, then `RangeError: Map maximum size
// exceeded`, where Prism returns its 8,667 tokens). Counted through Map.prototype.set: the most
// tokens any map holds at once.
describe("Groovy: memory stays linear in a rematch cascade", () => {
  it(`'"' repeated 1,000 times: pending insides stay linear`, () => {
    const run = tokenizerFor("groovy")!;
    const set = Map.prototype.set;
    let peak = 0;
    Map.prototype.set = function (this: Map<unknown, unknown>, key: unknown, value: unknown) {
      const result = set.call(this, key, value);
      if (key instanceof Token && this.size > peak) peak = this.size;
      return result;
    };
    let tokens;
    try {
      tokens = run(`'"'`.repeat(1000));
    } finally {
      Map.prototype.set = set;
    }
    expect(tokens.length).toBe(1000);
    expect(peak).toBeLessThan(5000);
  });
});
