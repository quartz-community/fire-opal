import { describe } from "vitest";
import { sparql } from "../../src/languages/sparql";
import { growth } from "../growth-helper";
import { PIECES } from "./sparql-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "sparql",
  grammar: sparql,
  pieces: PIECES,
  files: corpus("sparql"),
  cases: 10000,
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
  });
});
