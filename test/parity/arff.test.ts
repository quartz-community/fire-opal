import { describe } from "vitest";
import { arff } from "../../src/languages/arff";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./arff-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "arff", grammar: arff, pieces: PIECES, files: corpus("arff"), cases: 10000 });

describe("arff: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("arff", {
    // one line: every quote's string runs over the escaped quotes after it to the end of the
    // text and fails (no closing quote): memoized per quote kind
    "escaped double quotes": '\\"',
    "a single quote, then escaped double quotes": "'\\\"",
    "double quotes ending in a backslash": '"a\\',
  });
});
