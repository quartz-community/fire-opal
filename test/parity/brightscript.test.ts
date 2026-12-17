import { describe, expect, it } from "vitest";
import { brightscriptExact } from "../../src/languages/brightscript";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { MATCHER_PIECES, PIECES } from "./brightscript-pieces";
import fs from "node:fs";
import { canonical, mutateSpaces, randomText, rng } from "./fuzz";
import { oracleTokens } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "brightscript",
  // the matchers exactly as Prism's regexes; the registered grammar (with the overflow check)
  // is compared below
  grammar: brightscriptExact,
  pieces: MATCHER_PIECES,
  languagePieces: PIECES,
  files: corpus("brightscript"),
  cases: 10000,
});

// The registered grammar (as Quartz tokenizes). A directive in a case the inner `directive` (no
// `i` flag) rejects recurses without end in Prism (its expression is the whole statement,
// BrightScript again): Prism overflows its stack, and ours throws a RangeError, on the same
// inputs (also where a greedy string or property swallows the statement later), except a nest of
// more than 500 statements Prism's stack still holds; on all others the tokens are Prism's.
describe("brightscript: the registered grammar, and directives in other case", () => {
  const run = tokenizerFor("brightscript")!;
  const outcome = (f: () => unknown) => {
    try {
      return JSON.stringify(f());
    } catch (e) {
      if (e instanceof RangeError) return "RangeError";
      throw e;
    }
  };
  it.each([
    "#IF x",
    "#End If",
    "  #Const a\n",
    "#if #ELSE",
    '"a\'b" #IF',
    "#error\n#Error x",
    // swallowed by a greedy string or property later (U+2028 is a line start for `^`), and a
    // statement nested in a swallowed one
    '"a\u2028#if #IF"',
    ',"\u2028#if #IF":',
    'x "\u2028#if #IF" + "b"',
    '"a\u2028#if #Else x" y',
    '"\u2028#if #if #IF"',
  ])("%j", (text) => {
    expect(outcome(() => oracleTokens(text, "brightscript"))).toBe("RangeError");
    expect(outcome(() => run(text))).toBe("RangeError");
  });
  // A swallowed nest of statements: Prism overflows where its stack ends (about 940 to 1,300
  // levels, depending on the stack), ours past 500 levels (the rehype plugin's MAX_DEPTH).
  it.each([
    [400, false],
    [5000, true],
  ])("a swallowed nest of %i directives: overflows %s", (levels, overflows) => {
    const text = '"\u2028' + "#if ".repeat(levels) + '"';
    const theirs = outcome(() => oracleTokens(text, "brightscript"));
    expect(theirs === "RangeError").toBe(overflows);
    expect(outcome(() => canonical(run(text)))).toBe(theirs);
  });
  it("on random input", () => {
    const random = rng(46);
    let overflows = 0;
    for (let n = 0; n < 5000; n++) {
      const raw = randomText(random, MATCHER_PIECES, 16);
      const text = n % 5 === 0 ? mutateSpaces(random, raw) : raw;
      const theirs = outcome(() => oracleTokens(text, "brightscript"));
      const ours = outcome(() => canonical(run(text)));
      if (theirs === "RangeError") overflows++;
      expect({ text, tokens: ours }).toEqual({ text, tokens: theirs });
    }
    expect(overflows).toBeGreaterThan(100);
  });
  it("on the real files", () => {
    for (const f of corpus("brightscript")) {
      const text = fs.readFileSync(f, "utf8");
      expect({ f, tokens: outcome(() => canonical(run(text))) }).toEqual({
        f,
        tokens: outcome(() => oracleTokens(text, "brightscript")),
      });
    }
  });
});

// Linear here; the first four are quadratic in Prism (docs/languages/brightscript.md, "Growth").
describe("brightscript: tokenizing time grows linearly", () => {
  growth("brightscript", {
    // each string swallows the comment that runs to the line's end; the rematch finds the comment
    // again on the rest, and Prism's `.*` runs to the line's end each time
    "strings swallowing a comment to the line's end": `x"'"`,
    "strings swallowing a rem comment to the line's end": 'x"rem"',
    "strings after commas swallowing a comment": `,"'" `,
    "property names swallowing a comment": `,"'":`,
    // one string of doubled quotes holding comment openers, to the line's end
    "a string of doubled quotes over comments": `"'"`,
    // unclosed strings on one line, each failing at the end of the text
    "unclosed strings with doubled quotes": '"a""',
  });
});
