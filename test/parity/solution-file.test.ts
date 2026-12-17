import { describe } from "vitest";
import { definition } from "../../src/languages/solution-file";
import { growth } from "../growth-helper";
import { PIECES } from "./solution-file-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "solution-file",
  grammar: definition.grammar,
  pieces: PIECES,
  files: corpus("solution-file"),
  cases: 10000,
});

// Quadratic in Prism, linear here
describe("solution-file growth", () => {
  growth("solution-file", {
    // each string swallows the comment that starts inside it, and the comment pattern runs
    // again on the rest of the line
    "strings holding a #": '"#"',
    "single-quoted strings holding a #": "'#'",
    // `property`'s `[^\r\n"#=()]*` crosses U+2028, which `^` doesn't: every line start scans
    // the same run to its end
    "property names across U+2028": "a\u2028",
    // the same with a name `object` tries first (its `.*` stops at U+2028, no block)
    "object-like names across U+2028": "Foo\u2028",
  });
});
