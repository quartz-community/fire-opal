import { describe, expect, it } from "vitest";
import type { Pattern } from "../../src/core/grammar";
import { sparql } from "../../src/languages/sparql";
import { growth } from "../growth-helper";
import { PIECES } from "./sparql-pieces";
import { corpus } from "./corpus";
import { mutateSpaces, prismMatch, prismPatterns, randomText, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "sparql",
  grammar: sparql,
  pieces: PIECES,
  files: corpus("sparql"),
  cases: 10000,
});

// The greedy matchers are wrapped in Turtle's `lastAnswer` cache (keyed by the text). The suite
// calls each matcher once per text; here each text is searched several times, from starts in
// random order (forwards, backwards, inside the last match), as rematches do: the cache must
// still answer what the regex would with `lastIndex = from`.
describe("sparql: cached matchers, starts in any order", () => {
  for (const [type, value] of Object.entries(sparql)) {
    const list = (Array.isArray(value) ? value : [value]) as Pattern[];
    list.forEach((pattern, j) => {
      if (!pattern.greedy) return;
      it(`${type}[${j}]`, () => {
        const theirs = prismPatterns("sparql", type)[j]!;
        const random = rng(0x0dd + type.length * 7919 + j);
        let hits = 0;
        for (let n = 0; n < 4000; n++) {
          const raw = randomText(random, PIECES, 16);
          const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
          let from = Math.floor(random() * (text.length + 1));
          for (let r = 0; r < 8; r++) {
            const expected = prismMatch(theirs, text, from);
            if (expected) hits++;
            const mine = pattern.match(text, from);
            if (JSON.stringify(mine) !== JSON.stringify(expected))
              expect({ text, from, match: mine }).toEqual({ text, from, match: expected });
            // next: just after this start (often inside the match), before it, or anywhere
            const s = random();
            if (s < 0.4 && expected)
              from = expected.index + 1 + Math.floor(random() * expected.length);
            else if (s < 0.6) from = from + 1;
            else if (s < 0.8) from = Math.max(0, from - 1 - Math.floor(random() * 4));
            else from = Math.floor(random() * (text.length + 1));
            if (from > text.length) from = text.length;
          }
        }
        expect(hits).toBeGreaterThanOrEqual(1000);
      });
    });
  }
});

// Inputs where Prism grows faster than linear (docs/languages/sparql.md) and ours doesn't: each
// variable swallows the keyword, number or name token found in its word, and Prism rematches.
describe("sparql: linear growth", () => {
  growth("sparql", {
    "variables named a (the keyword)": "?a",
    "variables named by a digit": "?1",
    "variables and the keyword a": "a ?",
    "variables before prefixed names": "x:?a",
    "variables before url openers": "?a<",
    "dollar variables starting with a digit": "$1x",
    "unclosed strings over variables": '"?a\n',
    // Prism: Turtle's prefixed-name regex backtracks over every character from \xC0 up
    "function names before line separators": "isBLANK\u2028",
  });
});
