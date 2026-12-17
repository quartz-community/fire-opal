import { describe } from "vitest";
import { warpscript } from "../../src/languages/warpscript";
import { growth } from "../growth-helper";
import { PIECES } from "./warpscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "warpscript",
  grammar: warpscript,
  pieces: PIECES,
  files: corpus("warpscript"),
  cases: 10000,
});

describe("warpscript: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/warpscript.md, "Growth")
  growth("warpscript", {
    // each unclosed `<'` runs to the end: ours jumps to the next `'>` or backslash
    "unclosed multi-line strings": "<'",
    "unclosed multi-line strings with escapes": "<'\\a",
    "unclosed multi-line strings and block comments": "<'/*",
    "unclosed multi-line strings and double quotes": "<'\"",
    "double quotes and block comments": '"/*',
    // a string swallows the start of a line comment, which is matched again on the rest of the
    // line: ours finds the line's end by lookup
    "strings over line comments on one line": '"#"',
    "multi-line strings over line comments on one line": "<'#'>",
    "single quotes over // comments on one line": "'//'",
  });
});
