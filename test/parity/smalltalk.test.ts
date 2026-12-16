import { describe } from "vitest";
import { smalltalk } from "../../src/languages/smalltalk";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./smalltalk-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "smalltalk",
  grammar: smalltalk,
  pieces: PIECES,
  files: corpus("smalltalk"),
  cases: 10000,
});

// Prism is quadratic on these (docs/languages/smalltalk.md, "Growth"): strings that swallow the
// comments of doubled quotes make Prism rematch the comment pattern over the rest. Ours finds
// quotes by lookup and memoizes the quote scans, so it has to stay linear.
describe("smalltalk: linear where Prism is quadratic", () => {
  growth("smalltalk", {
    "a doubled single quote, a word and a comment of doubled quotes": '\'\'\'x""""',
    "a doubled single quote, a radix number and a comment of doubled quotes": '\'\'\'16r1F.e""""',
  });
});
