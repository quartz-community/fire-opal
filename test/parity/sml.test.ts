import { describe, expect, it } from "vitest";
import { sml } from "../../src/languages/sml";
import { growth } from "../growth-helper";
import { PIECES } from "./sml-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "sml", grammar: sml, pieces: PIECES, files: corpus("sml"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/sml.md, "Growth").
describe("SML: tokenizing time grows linearly", () => {
  growth("sml", {
    // every later quote escaped: each quote's string scanned to the end of the text
    "strings whose quotes are escaped": '"\\',
    // the same, reached through a type group: each `(` group and each string scans to the end
    "type groups before escaped quotes": ': (\\"',
  });
});

// Prism's own rematch cascade (docs/languages/sml.md, "Growth"): a type's group closes inside a
// string, the greedy `class-name` swallows that string, and the rematch pairs every later quote
// the other way, to the end of the text. The engine runs Prism's algorithm step for step, so these
// stay quadratic (as in Prism): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [': ("b)', ': ("b) ', ': {"b}', ': (a "b)', ': (a, "b)', ': (a, "b) c', '"b) : ('];

describe("SML: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), sml, "sml");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// The comment scans are memoized once a scan passes 64 characters, in a text of 256 characters or
// more: one memo for the outer body, another for the nested one. They must not share one: a
// nested comment that fails at a third `(*` and an outer comment from the `(*` after the first
// pass the same positions with different results.
describe("SML: comment memos", () => {
  const long = "a ".repeat(40);
  const texts = [
    `(* (* ${long} (* b *) *) x`,
    `(* (* (* ${long} *) *) *)`,
    `(* ${long} (* ${long} *) ${long} *) (* (* ${long}`,
    `(* (* ${long} (* (* ${long} *) *) *)`,
  ];
  for (const [i, text] of texts.entries()) {
    it(`nested and unclosed comments, long bodies (${i})`, () => {
      for (const t of [text.repeat(4), `val x = 1 ${text}`.repeat(3), (text + "\n").repeat(5)]) {
        const r = compareLanguage(t, sml, "sml");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
