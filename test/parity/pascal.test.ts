import { describe } from "vitest";
import { pascal } from "../../src/languages/pascal";
import { growth } from "../growth-helper";
import { PIECES } from "./pascal-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "pascal",
  grammar: pascal,
  pieces: PIECES,
  files: corpus("pascal"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// for 4k -> 16k characters in docs/languages/pascal.md).
describe("pascal: linear where Prism is quadratic", () => {
  growth("pascal", {
    // Prism's lazy `[\s\S]*?` runs to the end of the text from every opener without a close;
    // here the first opener's failure answers for every later one
    "unclosed directives": "{$ ",
    "unclosed brace comments": "{ ",
    "unclosed parenthesis comments": "(* ",
    "unclosed comments of both kinds": "(*{",
    "unclosed directives and parenthesis comments": "{$(*",
    "unclosed parenthesis comments after a quote": "' (*",
    // each `asm` looks for its `end;` to the end of the text (memoized here)
    "asm without end": "asm ",
    "asm without end, with unclosed directives": "asm {$",
    "asm without end, with unclosed comments": "asm (*",
  });
});
