import { describe } from "vitest";
import { racket } from "../../src/languages/racket";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./racket-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "racket",
  grammar: racket,
  pieces: PIECES,
  files: corpus("racket"),
  cases: 10000,
});

// Racket's own patterns (`lang`, `lambda-parameter`) after other tokens: linear in Prism too, and
// in ours because `lang` looks `#lang` up (it is greedy: searched again after every token).
describe("Racket: tokenizing time grows linearly", () => {
  growth("racket", {
    "strings, then a #lang line": '"\n#lang a"',
    "#lang lines holding a string opener": '\n#lang a"\n;"',
    "#lang not at a line's start after a comment": "; #lang\n",
    "lambdas holding a string opener": '[lambda [x"',
  });
});
