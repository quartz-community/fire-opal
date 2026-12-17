import { describe, expect, it } from "vitest";
import { abap } from "../../src/languages/abap";
import { ABAP_KEYWORDS } from "../../src/languages/abap-keywords";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { oracle } from "./oracle";
import { PIECES } from "./abap-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "abap", grammar: abap, pieces: PIECES, files: corpus("abap"), cases: 10000 });

describe("abap: the keyword list is Prism's", () => {
  it("every alternative of the keyword regex, in its order", () => {
    const re = (oracle().languages.abap as Record<string, { pattern: RegExp }>).keyword!.pattern;
    const body = re.source.slice("(\\s|\\.|^)(?:".length, -")(?![\\w-])".length);
    expect(ABAP_KEYWORDS).toEqual(
      body.split("|").map((alt) => alt.replace(/\\(.)/g, "$1").toLowerCase()),
    );
  });
});

// Long runs of what the memoized scans step over (string and template bodies that end or fail
// far away): they record only after 64 steps on texts of 256 characters or more, which the
// suite's random inputs hardly ever reach.
const LONG_PIECES = [
  ...PIECES,
  "'" + "a\\'".repeat(40),
  "`" + "a\\`".repeat(40) + "`",
  "'" + "x".repeat(80) + "\n",
  "}" + "a}".repeat(40),
  "|" + "\\|".repeat(40) + "{",
  "|" + "a".repeat(80) + "\\\u2028|",
  "\\'`a`".repeat(20),
  "\\'|a{".repeat(20),
  "'a\\".repeat(30),
  "x".repeat(80),
];

describe("abap: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xaba9);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, abap, "abap");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/abap.md). Each opener's scan runs to the end of the line (or the text) and
// fails; Prism scans again from the next opener, and again in every fragment a later match cuts.
const QUADRATIC_IN_PRISM: Record<string, string> = {
  "an escaped quote, then a backtick string": "\\'`a`",
  "an escaped backtick, then a quoted string": "\\`'a'",
  "quotes before escapes ending in a backslash": "'a\\",
  "closing braces with no `|` or `{` after them": "}",
  "template bars before a backslash": "|\\",
  "an escaped quote, then a template": "\\'|a{",
  "an escaped quote, then a template after a brace": "\\'}a|",
  "an escaped quote, then a keyword": "\\'*-INPUT ",
};

describe("abap: tokenizing time grows linearly", () => {
  growth("abap", QUADRATIC_IN_PRISM);
});

describe("abap: Prism's quadratic inputs give Prism's tokens", () => {
  for (const unit of Object.values(QUADRATIC_IN_PRISM)) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), abap, "abap");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
