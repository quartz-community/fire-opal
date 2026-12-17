import { describe } from "vitest";
import { icon } from "../../src/languages/icon";
import { growth } from "../growth-helper";
import { PIECES } from "./icon-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "icon", grammar: icon, pieces: PIECES, files: corpus("icon"), cases: 10000 });

// Rematch cascades on one line, quadratic in Prism (64k characters: 230 to 490 ms), linear here:
// each string swallows the comment that runs to the line's end, and the comment is matched again
// on the rest, to the end again.
describe("icon: linear growth", () => {
  growth("icon", {
    "strings that fail on _ before the quote, over comments": "'_'#",
    "escaped quotes over comments": '"\\"#',
    "escaped quotes over comments, other quote after": '"\\"#\'',
    "strings of an escaped quote over comments": "'\\'#",
    "continuations before the closing quote over comments": '"_"#',
    "strings with a continuation over comments": "'a_'#'",
    "single-quoted continuations before double-quoted comments": '\'_"#"',
  });
});
