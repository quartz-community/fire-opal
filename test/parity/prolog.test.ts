import { describe } from "vitest";
import { prolog } from "../../src/languages/prolog";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./prolog-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "prolog",
  grammar: prolog,
  pieces: PIECES,
  files: corpus("prolog"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 16k characters: 12x to 20x, docs/languages/prolog.md): a
// quote that doesn't close is followed by quotes inside its own escape chain, and each one scans
// the chain to the line end again. Ours memoizes where a quote body stops (`quoteClose`).
describe("prolog: unclosed escape chains stay linear", () => {
  growth("prolog", {
    '"\\ repeated': '"\\',
    "'\\ repeated": "'\\",
    "'\\\" repeated (both quote kinds)": "'\\\"",
    '"%"\' repeated (strings over comments)': '"%"\'',
  });
});

// Prism is quadratic on these too (11x to 25x): `\/\*[\s\S]*?\*\/` at each `/*` scans to the end
// for a `*/` that isn't there, and the greedy comment is searched again after every string or
// line comment. Ours looks the close up (`nextBlockClose`; `indexOf` there fails the last two).
describe("prolog: unclosed block comments stay linear", () => {
  growth("prolog", {
    '"/* repeated': '"/*',
    "/*' repeated": "/*'",
    "'/*\" repeated": "'/*\"",
    "/*%\\n repeated (line comments after an unclosed block)": "/*%\n",
    '/*"%\\n repeated': '/*"%\n',
  });
});

// Prism is quadratic on these through its own rematch cascade (16k -> 64k characters: 6x to 80x,
// 3 to 5 s at 64k; docs/languages/prolog.md): each quote opens a string that swallows the
// comments up to the next quote, the comments after it are matched again to the text's end, and
// so on for the next quote. The engine reproduces the cascade step for step; the greedy pass
// (`tokenizeProlog`) makes the same tokens in one pass.
describe("prolog: rematch cascades of strings over closed block comments stay linear", () => {
  growth("prolog", {
    '/*/*" repeated': '/*/*"',
    "*/'*/ repeated": "*/'*/",
    '"*/* repeated': '"*/*',
    '/*"* repeated': '/*"*',
    "/*/*' repeated": "/*/*'",
  });
});
