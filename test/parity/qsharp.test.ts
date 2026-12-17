import { describe, expect, it } from "vitest";
import { KEYWORD_KINDS, qsharp } from "../../src/languages/qsharp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { oracle } from "./oracle";
import { PIECES } from "./qsharp-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "qsharp",
  grammar: qsharp,
  pieces: PIECES,
  files: corpus("qsharp"),
  cases: 10000,
});

describe("Q#: the keyword lists are prism-qsharp.js's", () => {
  it("they rebuild the keyword regex", () => {
    const source = `\\b(?:${`${KEYWORD_KINDS.type} ${KEYWORD_KINDS.other}`.replace(/ /g, "|")})\\b`;
    const theirs = (oracle().languages.qsharp as Record<string, unknown>).keyword as RegExp;
    expect(source).toBe(theirs.source);
  });
});

// Repeated mixes of greedy openers (strings, interpolated strings, interpolations): where Prism's
// rematches cascade. The tokens must be Prism's.
const CASCADES = [
  '"$"',
  '$"{"',
  '$"{',
  '"//',
  '$"{"}"//',
  '\\"$"',
  '$"{{{{{',
  '"{$"',
  "$\"{'",
  '"$"//',
  '$"{"//',
  '"//$"{',
  '$"{"//"',
  '$"{1}//"',
  '$"{"}"$"//',
  "open a//",
  // quadratic in Prism and in ours (docs/languages/qsharp.md, "Growth"): Prism's own cascade
  '$"{\\""}',
  '$"{$"{"}',
  '$"\\"{"}',
  '$"{\\"a"}\\x',
];

describe("Q#: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 120]) {
        const r = compareLanguage(unit.repeat(n), qsharp, "qsharp");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// Memoized scans record positions only after 64 steps on texts of 256 characters or more, which
// the random pieces seldom reach inside strings and interpolations. Long runs of escapes do: each
// body scan (plain string, interpolated string, interpolation levels) then records, and a scan that
// shares another's memo (they end differently from the same position) reads its results.
const LONG_ATOMS = [
  '$"',
  '{\\"a"}',
  '{"',
  '"',
  "}",
  "{",
  "a",
  '\\"',
  " ",
  "\n",
  "{{",
  '$"{',
  '$"{{',
  "}}",
  '"}',
];

describe("Q#: long escape runs in strings and interpolations", () => {
  it("a plain string starting at an inner string's closing quote", () => {
    const text = '$"{\\"a"}' + "\\x".repeat(300) + '{"';
    const r = compareLanguage(text, qsharp, "qsharp");
    expect(r.ours).toBe(r.theirs);
  });

  it("on random input with long escape runs", () => {
    const random = rng(46);
    for (let n = 0; n < 400; n++) {
      let text = "";
      const atoms = 4 + Math.floor(random() * 30);
      for (let i = 0; i < atoms; i++) {
        text +=
          random() < 0.2
            ? "\\x".repeat(20 + Math.floor(random() * 200))
            : LONG_ATOMS[Math.floor(random() * LONG_ATOMS.length)]!;
      }
      const r = compareLanguage(text, qsharp, "qsharp");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });
});

describe("Q#: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/qsharp.md, "Growth"): ours has to stay linear
  growth("qsharp", {
    // a string swallows the start of a line comment; the rest of the line is searched again
    "strings and interpolated strings swallowing line comments": '"$"//',
    "interpolations holding strings swallowing line comments": '$"{"//',
    "line comments in interpolated strings": '"//$"{',
  });
});
