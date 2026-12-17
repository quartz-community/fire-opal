import { describe } from "vitest";
import { uorazor } from "../../src/languages/uorazor";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./uorazor-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "uorazor",
  grammar: uorazor,
  pieces: PIECES,
  files: corpus("uorazor"),
  cases: 10000,
});

// Rematch cascades: a greedy string swallows the comment that starts inside it (or a comment
// swallows strings), and Prism retries the earlier patterns on what changed. Prism grows
// quadratically on these (docs/languages/uorazor.md, "Growth"); ours must stay linear.
describe("uorazor: tokenizing time grows linearly", () => {
  growth("uorazor", {
    "strings holding a hash comment": "'#'",
    "strings holding a slash comment": '"//"',
    "strings holding a hash, then a quote": '"#"\'',
    "nested quotes around a hash": "\"'#'\"",
    "strings holding a hash, then a space": "'#' ",
    "unclosed strings ending in a backslash": '"\\',
    "hash comments before strings across lines": "# '\n'",
  });
});
