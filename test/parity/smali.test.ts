import { describe } from "vitest";
import { smali } from "../../src/languages/smali";
import { growth } from "../growth-helper";
import { PIECES } from "./smali-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "smali",
  grammar: smali,
  pieces: PIECES,
  files: corpus("smali"),
  cases: 10000,
});

// Inputs where Prism is quadratic (class-name's regex from every `L` runs to the end): ours has
// to stay linear.
describe("smali: growth", () => {
  growth("smali", {
    // the `(?:\w+\/)*` loop from every `L` runs over all the segments after it
    "class names without a ;": "La/a/",
    "class names inside word runs": "aLa/",
    // the last part `[\w$]+` from every `L` runs to the end
    "word and dollar runs": "La$",
    "dollar runs with an L in each": "a$a$L",
  });
});
