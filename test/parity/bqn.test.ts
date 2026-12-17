import { describe, expect, it } from "vitest";
import { bqn } from "../../src/languages/bqn";
import { growth } from "../growth-helper";
import { PIECES } from "./bqn-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "bqn", grammar: bqn, pieces: PIECES, files: corpus("bqn"), cases: 10000 });

// The string scan's memo is read only inside a rematch cascade whose scan takes more than 16
// steps: a character `'"'` followed by a long run of `""` pairs, repeated (random input doesn't
// build one). Closed and unclosed (a trailing `"` leaves only pairs after the last opener).
describe("bqn: long runs of quote pairs in a cascade give Prism's tokens", () => {
  for (const [name, unit] of Object.entries({
    "'\"' then pairs": (n: number) => "'\"'" + '""'.repeat(n),
    "'\"' then pairs and a letter": (n: number) => "'\"'" + '""'.repeat(n) + "x",
    '"\'" then pairs': (n: number) => '"\'"' + '""'.repeat(n),
  })) {
    it(name, () => {
      for (const n of [16, 17, 25, 40])
        for (const r of [2, 3, 5])
          for (const tail of ["", '"', "x", "\n"]) {
            const text = unit(n).repeat(r) + tail;
            const c = compareLanguage(text, bqn, "bqn");
            expect(c.ours, JSON.stringify(text)).toBe(c.theirs);
          }
    });
  }
});

// Inputs where Prism is quadratic and ours is linear (docs/languages/bqn.md, "Growth"): the
// `{` lookahead scans to the line's end at every `{` (ours looks `}.` and the line end up), and
// the name patterns rescan a run of name characters from every start in it (ours skips the run).
describe("bqn growth", () => {
  growth("bqn", {
    "braces on one line": "{",
    "braces and names on one line": "{a",
    "namespace braces on one line": "{}.",
    "one long name (digits and e)": "1e",
    "one long name with ¯": "a¯",
  });
});
