import { describe } from "vitest";
import { parigp } from "../../src/languages/parigp";
import { growth } from "../growth-helper";
import { PIECES } from "./parigp-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "parigp",
  grammar: parigp,
  pieces: PIECES,
  files: corpus("parigp"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (64k characters: Prism 0.3 to 9 s) and ours
// stays linear.
describe("parigp: linear growth", () => {
  growth("parigp", {
    // every word start scans the run of words and spaces for a `(` (function)
    "words and spaces without a (": "a ",
    "names and spaces without a (": "f a b ",
    // one number: `(?: *\d)*` (Prism retries the number at each digit in a fragment)
    "digits and spaces": "1 ",
    // each string swallows the next unclosed /*, which is rematched
    "strings then an unclosed /*": '"/*',
    "an unclosed /* then a string": '/*"',
    "empty strings then an unclosed /*": '""/*',
    "unclosed /* then a \\\\ comment": "/*\\\\\n",
  });
});
