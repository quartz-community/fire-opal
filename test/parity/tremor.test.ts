import { describe, expect, it } from "vitest";
import { tremor } from "../../src/languages/tremor";
import { growth } from "../growth-helper";
import { PIECES } from "./tremor-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "tremor",
  grammar: tremor,
  pieces: PIECES,
  files: corpus("tremor"),
  cases: 10000,
});

// Long runs of what the memoized scans step over (string, heredoc, interpolation and extractor
// bodies that end or fail far away): they record only after 64 steps on texts of 256 characters
// or more, which the suite's random inputs hardly ever reach. Each scan kind has its own memo.
const LONG_PIECES = [
  ...PIECES,
  '"' + "a\\x".repeat(70),
  '"' + "a\\x#y".repeat(40) + '"',
  '"' + "#a".repeat(70) + "\n",
  '"""' + "\\x".repeat(70),
  '"""' + '#a"'.repeat(40) + '"""',
  '"""' + "\\x".repeat(40) + '\n"',
  '"#{' + '"\\x'.repeat(70),
  '"#{' + "{a}".repeat(70) + '}"',
  '"#{"' + "\\x".repeat(70) + '"}"',
  '"#{"' + "\\x".repeat(70) + '#{"a"}\n',
  '"""#{' + '"x"'.repeat(70) + '}"""',
  "#{" + '"x"'.repeat(70) + "}",
  '"""' + '"x"'.repeat(70) + "#{",
  "a|" + "\\x".repeat(70) + "|",
  "a|" + "\\x".repeat(70) + "\n",
  "\\x".repeat(40),
  "#a".repeat(40),
  "x".repeat(80),
];

describe("tremor: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x7e3a);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, tremor, "tremor");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Long runs that more than one scan steps over at the same positions: a heredoc's body and an
// interpolation's (after each `"x"`), a string's body and an interpolation's string (after each
// escape; the U+2028 ends the `#{` line comment, so the inner string's quote can start a string
// of its own). A memo shared by two kinds of scan gives one's result to the other.
const SHARED_STEP_PIECES = [
  '"x"'.repeat(70),
  "{a}".repeat(70),
  "\\x".repeat(70),
  '"#{ "' + "\\x".repeat(70) + '#{"a"}\n',
  '"""',
  "#{",
  '"',
  "}",
  " ",
  "\\",
  "\n",
  "a",
  "|",
  "a|",
];

describe("tremor: tokens are Obsidian's where scans share positions", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(5);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 3 + Math.floor(random() * 12);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += SHARED_STEP_PIECES[Math.floor(random() * SHARED_STEP_PIECES.length)];
      const r = compareLanguage(text, tremor, "tremor");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/tremor.md): each opener's scan runs to the end of the text and fails, and
// Prism scans again from the next opener.
const QUADRATIC_IN_PRISM: Record<string, string> = {
  "a backtick before a heredoc opener": '`"""',
  "a block comment opener before a quote": '/*"',
};

describe("tremor: tokenizing time grows linearly", () => {
  growth("tremor", QUADRATIC_IN_PRISM);
});

describe("tremor: Prism's quadratic inputs give Prism's tokens", () => {
  for (const unit of Object.values(QUADRATIC_IN_PRISM)) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), tremor, "tremor");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
