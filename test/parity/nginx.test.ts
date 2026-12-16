import { describe } from "vitest";
import { nginx } from "../../src/languages/nginx";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./nginx-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "nginx",
  grammar: nginx,
  pieces: PIECES,
  files: corpus("nginx"),
  cases: 10000,
});

// Prism is quadratic on these (4k -> 64k characters: 100x to 300x, docs/languages/nginx.md):
// `directive` can start at every word after whitespace, and without a `;` or `{` ahead (or with
// an unclosed string or a `}` on the way) each start's lazy loop runs to the end of the text
// before it fails. Ours memoizes the loop (and the strings it crosses) by position, so it has to
// stay linear.
describe("nginx: linear where Prism is quadratic", () => {
  growth("nginx", {
    "words without a ;": "a b ",
    "words before an unclosed double-quoted string": ' a"',
    "words before an unclosed single-quoted string": " a'",
    "escaped quotes": " a\\'",
    "comments between words": " a #c\n",
    "comments after a ;": "a b #c;\n",
    "booleans without a ;": " on",
    "numbers without a ;": " 1",
  });
});
