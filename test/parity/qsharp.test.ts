import { describe, expect, it } from "vitest";
import { KEYWORD_KINDS, qsharp } from "../../src/languages/qsharp";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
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

describe("Q#: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/qsharp.md, "Growth"): ours has to stay linear
  growth("qsharp", {
    // a string swallows the start of a line comment; the rest of the line is searched again
    "strings and interpolated strings swallowing line comments": '"$"//',
    "interpolations holding strings swallowing line comments": '$"{"//',
    "line comments in interpolated strings": '"//$"{',
  });
});
