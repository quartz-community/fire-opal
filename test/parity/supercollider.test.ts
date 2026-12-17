import { describe } from "vitest";
import { supercollider } from "../../src/languages/supercollider";
import { growth } from "../growth-helper";
import { PIECES } from "./supercollider-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "supercollider",
  grammar: supercollider,
  pieces: PIECES,
  files: corpus("supercollider"),
  cases: 10000,
});

describe("supercollider: linear where Prism's rematches are quadratic", () => {
  growth("supercollider", {
    // strings, symbols and chars swallow the comments that start inside them, and the
    // comments are searched again after every match (memoized block-comment bodies here)
    "strings opening a comment": '"/*',
    "comments opening a string": '/*"',
    "symbols opening a comment": "'/*",
    "comments opening a symbol": "/*'",
    "chars opening a comment": "$/*",
    "symbols opening a string": "'\"",
    // `/*/*` holds a `*/`: each opener's block (with its one nested comment) chains through the
    // rest of the text
    "block comments chaining nested ones": "/* /*",
    "closed nested comments in an unclosed block": "/*/**/",
    "closed comments before a string and an unclosed comment": '/**/"/*',
    // one string (symbol) to the end, its backslashes searched for by lookup
    "escaped quotes in one string": '"\\',
    "escaped quotes in one symbol": "'\\",
  });
});
