import { describe } from "vitest";
import { odin } from "../../src/languages/odin";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./odin-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "odin", grammar: odin, pieces: PIECES, files: corpus("odin"), cases: 10000 });

describe("odin: tokenizing time grows linearly", () => {
  growth("odin", {
    // one line: Prism's greedy `//` search finds one inside each later block comment, skips it
    // and searches again, each time scanning to the line's end (Prism is quadratic)
    "block comments with a // inside /* c *//* a /* b */ c */1": "/* c *//* a /* b */ c */1",
    // a block comment that runs to the end of the text one nested comment at a time, its start
    // swallowed by a `//` on each line: Prism tries the next one again (quadratic in Prism)
    "line comments over nested block comments //*// c": "//*// c\nnot_in",
    // the same for `#!`
    "block comments with #! inside /*#!*/": "/*#!*/",
  });
});
