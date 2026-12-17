import { describe } from "vitest";
import { xojo } from "../../src/languages/xojo";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./xojo-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "xojo", grammar: xojo, pieces: PIECES, files: corpus("xojo"), cases: 10000 });

// Linear here; the first three are quadratic in Prism (docs/languages/xojo.md, "Growth").
describe("Xojo: tokenizing time grows linearly", () => {
  growth("xojo", {
    // one line: each string swallows the comment that runs to the line's end, and Prism's `.+`
    // runs to the end again on every rest
    "strings swallowing a comment to the line's end": `a"b'c"d`,
    "strings swallowing a `//` comment to the line's end": 'x"//y"',
    "strings swallowing a comment, `r`s around": `r"'r"`,
    // every `r` is a comment candidate that starts no `REM`
    "r repeated": "r",
  });
});
