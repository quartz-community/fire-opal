import { describe } from "vitest";
import { sass } from "../../src/languages/sass";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./sass-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "sass", grammar: sass, pieces: PIECES, files: corpus("sass"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/sass.md, "Growth"). Lines cut by U+2028 (a line start for `^`, but taken by the
// selector's `[^,\r\n]`): the selector is tried at every line start, each inside an earlier token,
// and each scanned to the end of the text before the part ends were looked up.
describe("sass: tokenizing time grows linearly", () => {
  growth("sass", {
    "urls with a quoted string, lines cut by U+2028": 'url("c")a ba',
    "urls, lines cut by U+2028": "url(a.png)a b",
    "variable lines with operators, lines cut by U+2028": "$z: $a * 3 % 2#{a} b",
    "functions, lines cut by U+2028": "f(x) b",
  });
});
