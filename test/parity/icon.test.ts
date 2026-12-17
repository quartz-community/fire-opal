import { describe } from "vitest";
import { icon } from "../../src/languages/icon";
import { growth } from "../growth-helper";
import { PIECES } from "./icon-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "icon", grammar: icon, pieces: PIECES, files: corpus("icon"), cases: 10000 });

// Unclosed runs of escaped quotes, quadratic in Prism (64k characters: about 3 s): every quote
// starts a string that is scanned to the end of the text before it fails. Rematch cascades on one
// line, quadratic in Prism (64k characters: 140 to 490 ms), linear here: each string swallows the
// comment that runs to the line's end, and the comment is matched again on the rest, to the end
// again.
describe("icon: linear growth", () => {
  growth("icon", {
    "unclosed escaped double quotes": '"\\',
    "unclosed escaped single quotes": "'\\",
    "double-quoted strings over single-quoted comments": '"a\'#"',
    "continuations in mixed quotes over comments": "'_\"_'#\"",
    "escaped quotes of both kinds over comments": "\"\\\"'\\'#",
    "strings that fail on _ before the quote, over comments": "'_'#",
    "escaped quotes over comments": '"\\"#',
    "escaped quotes over comments, other quote after": '"\\"#\'',
    "strings of an escaped quote over comments": "'\\'#",
    "continuations before the closing quote over comments": '"_"#',
    "strings with a continuation over comments": "'a_'#'",
    "single-quoted continuations before double-quoted comments": '\'_"#"',
  });
});
