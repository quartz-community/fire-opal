import { describe } from "vitest";
import { applescript } from "../../src/languages/applescript";
import { growth } from "../growth-helper";
import { PIECES } from "./applescript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "applescript",
  grammar: applescript,
  pieces: PIECES,
  files: corpus("applescript"),
  cases: 10000,
});

// Quadratic in Prism (each `(*` scans to the end for its `*)`, nested comments included), linear
// here: the comment's walk is memoized on the whole text.
describe("applescript: tokenizing time grows linearly", () => {
  growth("applescript", {
    "(*) repeated": "(*)",
    "(*(*) repeated": "(*(*)",
    "(* (* *) repeated": "(* (* *) ",
    "(* repeated": "(* ",
    "(*(* repeated": "(*(*",
    '"(* repeated': '"(*',
    '(*" repeated': '(*"',
    'x(*"-- repeated': 'x(*"--',
  });
});
