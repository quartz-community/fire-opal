import { describe } from "vitest";
import { mel } from "../../src/languages/mel";
import { growth } from "../growth-helper";
import { PIECES } from "./mel-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "mel", grammar: mel, pieces: PIECES, files: corpus("mel"), cases: 10000 });

// Quadratic in Prism, linear here: unclosed strings, backtick expressions and block comments,
// each start scanning to the end of the text (memoized bodies, `*/` and `//` by lookup)
describe("mel growth", () => {
  growth("mel", {
    "a string opener before a block comment opener": '"/*',
    "a block comment opener before a string opener": '/*"',
    "a backtick opener before a block comment opener": "`/*",
    "a block comment opener before a backtick opener": "/*`",
    "a string opener and a backslash": '"\\',
    "a backtick opener and a backslash": "`\\",
  });
});
