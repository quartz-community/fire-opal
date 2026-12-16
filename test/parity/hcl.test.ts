import { describe } from "vitest";
import { hcl } from "../../src/languages/hcl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./hcl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "hcl", grammar: hcl, pieces: PIECES, files: corpus("hcl"), cases: 10000 });

// Prism is quadratic on these (16k -> 64k characters: 13x to 16x, docs/languages/hcl.md): every
// `<<A` that doesn't close searches the lines after it for `A` to the end of the text, and the
// greedy heredoc is searched again after every string. Ours looks the closing line up in a table
// of the text's lines (`heredocClose`).
describe("hcl: unclosed heredocs stay linear", () => {
  growth("hcl", {
    "<<A\\n repeated": "<<A\n",
    '"<<A\\n repeated (strings between them)': '"<<A\n',
    '<<A\\n#"\\n repeated (comments and strings)': '<<A\n#"\n',
    '#<<A\\n" repeated': '#<<A\n"',
  });
});

// Prism is quadratic on these too (16k -> 64k: 11x to 12x): strings over block comments and
// interpolations that don't close.
describe("hcl: strings over comments and unclosed interpolations stay linear", () => {
  growth("hcl", {
    '"/*"*/ repeated': '"/*"*/',
    '/*"*/" repeated': '/*"*/"',
    'a = "${" repeated': 'a = "${"',
  });
});

// Prism is quadratic on these (16k -> 64k: 12x to 17x): a quote whose body never closes is
// followed by quotes inside its own escape chain (or interpolation), and each one scans the
// chain to the end again. Ours memoizes where a body stops (`stringScan`, `interpScan`,
// `dqScan`).
describe("hcl: unclosed escape chains stay linear", () => {
  growth("hcl", {
    '"\\ repeated': '"\\',
    '"${"\\ repeated (inside an interpolation)': '"${"\\',
    '"$\\ repeated': '"$\\',
    'a = "\\ repeated': 'a = "\\',
  });
});
