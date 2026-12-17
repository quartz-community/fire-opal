import { describe, expect, it } from "vitest";
import { neon } from "../../src/languages/neon";
import { growth } from "../growth-helper";
import { PIECES } from "./neon-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "neon", grammar: neon, pieces: PIECES, files: corpus("neon"), cases: 10000 });

// The triple-quoted body scan is memoized per quote kind, and records only after 64 steps (64
// lines): texts with both kinds of body over 64 lines, closed and unclosed, in both orders
describe("neon: long triple-quoted bodies of both kinds", () => {
  it("tokens are Obsidian's", () => {
    const body = (line: string, eol: string) => `${line}${eol}`.repeat(100);
    for (const eol of ["\n", "\r\n"]) {
      for (const [first, second] of [
        ["'''", '"""'],
        ['"""', "'''"],
      ]) {
        for (const closeFirst of [false, true]) {
          for (const closeSecond of [false, true]) {
            const text =
              `x: ${first}${eol}${body("a", eol)}${closeFirst ? `${first}${eol}` : ""}` +
              `y: ${second}${eol}${body("b", eol)}${closeSecond ? `${second}${eol}` : ""}`;
            const r = compareLanguage(text, neon, "neon");
            if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
          }
        }
      }
    }
  });
});

// Prism's rematch cascades (quadratic there): each unclosed triple quote's body runs to the end of
// the text, and a string that swallows a comment or another opener is matched again after it
describe("neon growth", () => {
  growth("neon", {
    "a comment holding a triple quote": "# '''\n",
    "triple quotes of both kinds": " ''' \"\"\"\n",
    "an unclosed triple quote before a quote": '="""\n"\n',
    "list items opening triple quotes": "- '''\n- \"\n",
    "unclosed triple quotes ending in \\r": "'''\r",
  });
});
