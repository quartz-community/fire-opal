import { describe } from "vitest";
import { python } from "../../src/languages/python";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./python-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "python",
  grammar: python,
  pieces: PIECES,
  files: corpus("python"),
  cases: 10000,
});

describe("Python: tokenizing time grows linearly", () => {
  growth("python", {
    // every string search looked for the next quote of both kinds: with one kind absent, each
    // search crossed the rest of the text (the next quote is a lookup now)
    "strings without a double quote": "'\\\\'",
    "strings without a single quote, swallowing comments": '"#',
    "triple strings without a double quote": "'''a'",
    // Prism is quadratic here (each string swallows a comment, and the rematch runs the comment
    // pattern over the rest): ours has to stay linear
    "comments in strings": "'#'",
  });
});
