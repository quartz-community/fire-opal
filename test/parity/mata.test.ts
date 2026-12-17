import { describe } from "vitest";
import { mata } from "../../src/languages/mata";
import { growth } from "../growth-helper";
import { PIECES } from "./mata-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "mata", grammar: mata, pieces: PIECES, files: corpus("mata"), cases: 10000 });

describe("mata: linear where Prism's rematches are quadratic", () => {
  growth("mata", {
    // `/*/*` holds a `*/`: each opener's block (with its one nested comment) chains through the
    // rest of the text, and the comments are matched again after every match (memoized here)
    "block comments chaining nested ones": "/* /*",
    "closed nested comments in an unclosed block": "/*/**/",
    "closed comments before a string and an unclosed comment": '/**/"/*',
    // strings swallow the comments that start inside them, and the comments are searched again
    "strings opening a comment": '"/*',
    "comments opening a string": '/*"',
    "compound strings opening a comment": '`""/*',
    "strings, then an unclosed compound string": '\'"x""/*',
    // each unclosed compound string looks for `"` + closing quote to its line's end
    "unclosed compound strings with quotes": '`"a"b',
  });
});
