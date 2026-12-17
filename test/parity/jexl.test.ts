import { describe } from "vitest";
import { jexl } from "../../src/languages/jexl";
import { PIECES } from "./jexl-pieces";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { paritySuite } from "./suite";

paritySuite({ prism: "jexl", grammar: jexl, pieces: PIECES, files: corpus("jexl"), cases: 10000 });

// Quadratic in Prism (every quote starts a string that escapes its way to the end of the text
// without closing), linear here: the string body's scan is memoized on the whole text.
describe("jexl: linear where Prism is quadratic", () => {
  growth("jexl", {
    "unclosed strings full of escapes": "'\\\\\\",
    // each closed string cuts a new fragment: the unclosed one's scan must outlive it
    "closed strings before unclosed ones": "'a'\\\"",
  });
});
