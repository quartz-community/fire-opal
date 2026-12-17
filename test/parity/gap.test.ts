import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { compareLanguage } from "./fuzz";
import { gap } from "../../src/languages/gap";
import { growth } from "../growth-helper";
import { PIECES } from "./gap-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "gap", grammar: gap, pieces: PIECES, files: corpus("gap"), cases: 10000 });

// No input was found where Prism is superlinear; these guard the memoized scans (the walk over
// `gap>` occurrences to the next prompt at a line start, the body of an unclosed `"` string) and
// the lookups (an unclosed `"""`), which would otherwise rescan the rest of the text.
describe("GAP: tokenizing time grows linearly", () => {
  growth("gap", {
    "`gap>` not at a line start": "xgap>",
    "an unclosed string of escaped quotes": '"\\',
    "unclosed triple quotes": '"""a',
    "prompts with unclosed strings": '\ngap> "\\',
  });
});

// A shell's input is GAP again: `gap>gap>…` nests one level per prompt (the fuzz pieces that end
// in a prompt end with a line break, so that the growth search doesn't build such nests). Prism
// recurses as deep and runs out of stack at about 1,500 levels; ours doesn't.
describe("GAP: deeply nested prompts", () => {
  for (const tail of ["", ' f("a\n> b"); # c\n> 1..2']) {
    it(`"gap>" repeated, then ${JSON.stringify(tail)}: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage("gap>".repeat(500) + tail, gap, "gap");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("gap")!("gap>".repeat(5000) + tail)).not.toThrow();
    });
  }
});
