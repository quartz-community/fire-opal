import { describe } from "vitest";
import { rip } from "../../src/languages/rip";
import { growth } from "../growth-helper";
import { PIECES } from "./rip-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "rip", grammar: rip, pieces: PIECES, files: corpus("rip"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically: ours has to stay linear
describe("rip growth", () => {
  growth("rip", {
    // rematch cascades: each string swallows the comment that starts inside it
    "strings holding a #": '"#"',
    "single-quoted strings holding a #": "'#'",
    "strings holding a # between regexes": '/"#"/',
    "a char before strings holding a #": "`a'#'",
    "regexes holding a # in strings": "'/#/'",
    // every string start scanned to the end of the line (unclosed: its last backslash ends it)
    "strings of escaped quotes": '"\\',
    // every regex start scanned to the end of the line (an unclosed class)
    "unclosed regex classes": "/[",
    "unclosed regex classes with escapes": "/[\\",
  });
});
