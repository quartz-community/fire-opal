import { describe } from "vitest";
import { pure } from "../../src/languages/pure";
import { growth } from "../growth-helper";
import { PIECES } from "./pure-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "pure", grammar: pure, pieces: PIECES, files: corpus("pure"), cases: 10000 });

// Prism's rematch cascades (quadratic there, 64k characters: 100 to 640 ms): a greedy string or
// inline block swallows a comment or the other's opener, and what it cut is matched again
describe("pure growth", () => {
  growth("pure", {
    "unclosed strings before an inline block's opener": '"%<',
    "inline block openers before an unclosed string": '%<"',
    "strings holding a line comment": '"//"; ',
    "an unclosed block comment, a quote and an opener": '/*"%<',
    "unclosed inline blocks holding a block comment": "%< /* %> ",
    "line comments holding a quote and an opener": '// "%<\n',
  });
});
