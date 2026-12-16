import { describe } from "vitest";
import { cmake } from "../../src/languages/cmake";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./cmake-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cmake",
  grammar: cmake,
  pieces: PIECES,
  files: corpus("cmake"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: ~16x, docs/languages/cmake.md): without a
// closing quote, every `"` starts a string whose body runs over escaped quotes to the end, and
// the next try starts at the next (escaped) quote. Ours remembers the body's end after each
// escaped quote.
describe("cmake: linear where Prism is quadratic", () => {
  growth("cmake", {
    'escaped quotes after a quote: "\\\\': '"\\',
    'escaped quotes: \\\\"': '\\"',
    'escaped quote and a comment: "\\\\"#': '"\\"#',
  });
});
