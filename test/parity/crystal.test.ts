import { describe, expect, it } from "vitest";
import { crystal } from "../../src/languages/crystal";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./crystal-pieces";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "crystal",
  grammar: crystal,
  pieces: PIECES,
  files: corpus("crystal"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "\n".repeat(70),
  "@[" + "a".repeat(70) + "]",
  "@[" + "a ".repeat(40),
  "@[" + "@[".repeat(40),
  "{{" + "x".repeat(70) + "}}",
  "{{" + "{{".repeat(40),
  "{%" + "{%".repeat(40) + "%}",
  "{%" + " ".repeat(70) + "\n%}",
  "'" + "'".repeat(70),
  "'a".repeat(40),
  '"' + "a".repeat(70),
  "." + " ".repeat(70) + "is_a?",
  "1" + "_1".repeat(40) + "x",
  "1" + "_1".repeat(40) + ".5",
];

describe("Crystal: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x63);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, crystal, "crystal");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 180_000);
});

// The char search is memoized: long runs of failing `'` candidates before matching constructs.
const MEMO_FAIL = ["'\n", "'abc", "' ", "'\\u{", "@[\n", "{{\n", "{%\n", '"\n'];
const MEMO_OK = ["'a'", "'\\n'", "'\\u{41}'", "@[A]", "{{x}}", "{%x%}", '"s"', "\n", "x"];

describe("Crystal: memoized searches", () => {
  it("each failing unit repeated before each construct", () => {
    for (const fail of MEMO_FAIL) {
      for (const a of MEMO_OK) {
        for (const b of MEMO_OK) {
          const text = fail.repeat(70) + a + fail.repeat(70) + b;
          const r = compareLanguage(text, crystal, "crystal");
          if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
        }
      }
    }
  }, 180_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/crystal.md, "Growth").
describe("Crystal: tokenizing time grows linearly", () => {
  growth("crystal", {
    // each `@[` looks for a `]` up to its line end
    "unclosed attributes": "@[",
    "unclosed attributes with a word": "@[a",
    // each `{{` or `{%` looks for its closer up to its line end
    "unclosed brace expansions": "{{",
    "unclosed percent expansions": "{%",
    "brace expansions closed once": "{{a}",
    "percent expansions closed once": "{%a%",
    "both expansion openers": "{{ {%",
    "attribute and expansion openers": "@[ {{",
  });
});

// Prism's own rematch cascades (docs/languages/crystal.md, "Growth"): Ruby's, with Crystal's
// greedy `char` as one more opener (`'` starts a char and a quoted string). The engine runs
// Prism's algorithm step for step, so these stay superlinear (as in Prism): the tokens must be
// Prism's. No timing test (load varies).
const CASCADES = [
  "'\"",
  "\"'",
  "'`",
  "'%|",
  "':\"",
  "'a\"",
  "{%'\"",
  "''\"",
  "'\"`",
  '"\'"',
  "'\"'",
  "\"''",
  "'/\"",
  "'%q|",
  "'\"%|",
  "\"'`",
  "'\"'\"'",
  "```'",
  "'\r'{%}",
];

describe("Crystal: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), crystal, "crystal");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
