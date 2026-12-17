import { describe } from "vitest";
import { idris } from "../../src/languages/idris";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./idris-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "idris",
  grammar: idris,
  pieces: PIECES,
  files: corpus("idris"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (or where ours did), and ours must stay
// linear (Prism's times in docs/languages/idris.md, "Growth").
describe("Idris: tokenizing time grows linearly", () => {
  growth("idris", {
    // an unclosed block comment: Prism's lazy body scans to the end at each `{-`
    "block comment openers": "{-",
    "strings and block comment openers": '"{-',
    "block comment openers and strings": '{-"',
    "doc comments and block comment openers": '"|||\n{-',
    // import statements after spaces on one line: each fragment after a module name starts a
    // line (`^` at a fragment's start) and walks back over its whitespace only
    "import statements after spaces": "  import A",
    "import statements after tabs": "\timport B",
    // unclosed strings whose quotes are escaped: Prism's greedy string scans to the end
    "unclosed strings with escaped quotes": '"\\',
  });
});
