import { describe } from "vitest";
import { q } from "../../src/languages/q";
import { growth } from "../growth-helper";
import { PIECES } from "./q-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "q", grammar: q, pieces: PIECES, files: corpus("q"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically (docs/languages/q.md, "Growth").
describe("q: tokenizing time grows linearly", () => {
  growth("q", {
    // every `"` escaped: each one's string scanned to the end (the body scan is memoized)
    "escaped quotes without a closing quote": '\\"',
    // each `/` line comment swallows a string, and the rematch runs the string pattern again
    "strings swallowed by line comments": 'x"\\ "\n/',
    // multi-line comments, each closed by a `\` line (LF and CR)
    "multi-line comments closed by a backslash line": "\n/\n\\\n",
    "multi-line comments closed by a backslash line (CR)": "\n/\r\\\r",
    // unclosed multi-line comments over `\` lines that don't close them: every line's `/` starts
    // one (the walk over those lines is memoized)
    "unclosed multi-line comments over \\l lines": "\n/\n\\l x",
    // unclosed multi-line comments (the text ends without a line break): each fails at the end
    "unclosed multi-line comments": "\n/\nx",
    // each multi-line comment fails at a U+2028, after a `\` line that doesn't close it
    "multi-line comments failed by U+2028 after a \\l line": "\n/\n\\l x\n ",
  });
});
