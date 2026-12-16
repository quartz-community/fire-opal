import { describe } from "vitest";
import { tcl } from "../../src/languages/tcl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./tcl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "tcl", grammar: tcl, pieces: PIECES, files: corpus("tcl"), cases: 10000 });

// Prism is quadratic on these (4k -> 16k characters: ~16x or more, docs/languages/tcl.md): every
// `"` starts a string whose body runs over escaped quotes to the end of the line, and every `${`
// a variable that scans to the end for a `}`. Ours memoizes the string body and looks the `}` up.
describe("tcl: linear where Prism is quadratic", () => {
  growth("tcl", {
    'escaped quotes after a quote: "\\\\': '"\\',
    'escaped quotes: \\\\"': '\\"',
    "unclosed ${": "${",
    "unclosed $${": "$${",
    'strings holding ${ and a comment: "${a #}"': '"${a #}"',
    'escaped quote, comment, string: \\\\"#"': '\\"#"',
  });
});
