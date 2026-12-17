import { describe } from "vitest";
import { oz } from "../../src/languages/oz";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./oz-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "oz", grammar: oz, pieces: PIECES, files: corpus("oz"), cases: 10000 });

// Prism is quadratic on these (4k -> 16k characters: ~16x, docs/languages/oz.md): a quote that
// doesn't close is followed by quotes inside its own escape chain, and each one scans the chain
// to the end again. Ours memoizes where a quoted body ends (`quoteEnd`, `variableEnd`), so it
// has to stay linear.
describe("oz: unclosed escape chains stay linear", () => {
  growth("oz", {
    '"\\ repeated (string)': '"\\',
    "'\\ repeated (atom)": "'\\",
    "`\\ repeated (variable)": "`\\",
  });
});

// Prism is quadratic on these too (an unclosed `/*` searched for its `*/` again at every `/*`,
// a string or atom scanned again from each quote): ours finds `*/` by lookup and memoizes the
// quoted bodies.
describe("oz: linear where Prism is quadratic", () => {
  growth("oz", {
    "/*' repeated": "/*'",
    "'/* repeated": "'/*",
    "'\"\"' repeated": "'\"\"'",
  });
});
