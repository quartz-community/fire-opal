import { describe } from "vitest";
import { stata } from "../../src/languages/stata";
import { growth } from "../growth-helper";
import { PIECES } from "./stata-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "stata",
  grammar: stata,
  pieces: PIECES,
  files: corpus("stata"),
  cases: 10000,
});

describe("stata: linear where Prism's rematches are quadratic", () => {
  growth("stata", {
    // strings swallow the comments that start inside them, and the comments are searched again
    "strings opening a comment": '"/*',
    "comments opening a string": '/*"',
    "compound strings opening a comment": '`""/*',
    "strings, then an unclosed compound string": '\'"x""/*',
    // each unclosed compound string looks for `"` + closing quote to its line's end
    "unclosed compound strings with quotes": '`"a"b',
    // each `‘` and word looks for a closing quote to the line's end (memoized lookups)
    "unclosed macro quotes": "‘a",
    // an embedded block's header looks for an `end` line (memoized)
    "mata headers without an end": "\nmata:",
    "strings before mata headers": '"\nmata:\n',
    "java headers without an end": "\njava:x\n",
    // line scans for comments, commands and block headers (memoized by line start)
    "prefix words after spaces": " by",
    "lines of commands": "\nx",
  });
});
