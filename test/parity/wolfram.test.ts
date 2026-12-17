import { describe } from "vitest";
import { wolfram } from "../../src/languages/wolfram";
import { growth } from "../growth-helper";
import { PIECES } from "./wolfram-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "wolfram",
  grammar: wolfram,
  pieces: PIECES,
  files: corpus("wolfram"),
  cases: 10000,
});

// Quadratic in Prism (each `(*` scans to the end for its `*)`, nested comments included, and
// strings swallow comments, rematching what follows), linear here: the comment's walk and the
// string's body are memoized on the whole text.
describe("wolfram: tokenizing time grows linearly", () => {
  growth("wolfram", {
    "(*) repeated": "(*)",
    "(*(* repeated": "(*(*",
    "(* repeated": "(* ",
    '"(* repeated': '"(*',
    '(*" repeated': '(*"',
    '"(*) repeated': '"(*)',
    '(*"(* repeated': '(*"(*',
    '(*(**)" repeated': '(*(**)"',
    '"a\\n(* repeated': '"a\n(*',
  });
});
