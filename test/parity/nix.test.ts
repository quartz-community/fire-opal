import { describe } from "vitest";
import { nix } from "../../src/languages/nix";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./nix-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "nix", grammar: nix, pieces: PIECES, files: corpus("nix"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically, or where ours did, and ours must stay
// linear (times in docs/languages/nix.md, "Growth").
describe("Nix: tokenizing time grows linearly", () => {
  growth("nix", {
    // a function name searched to the end of the text for each alternative (`foldl'` by indexOf)
    // after every match: one pass over the words now
    "function names and foldl' after paths": "<nixpkgs>foldl'",
    "function names after quotes": "'dirOf",
    // unclosed strings whose quotes are escaped: Prism's greedy string scans to the end from
    // each `"`, ours once (memoized)
    "unclosed strings with escaped quotes": '"\\',
    // unclosed block comments and strings: Prism's lazy body scans to the end at each `/*`
    "strings and block comment openers": '"/*',
    "block comment openers and strings": '/*"',
    "indented strings and block comment openers": "''/*",
    "strings, line comments": '"#"',
    // digits before letters: Prism's `\b\d+\b` tries each digit run again
    "digits before letters": "1a",
    // one long indented string (its escapes never close it): unclosed `${` scan to the end in
    // Prism, and closed ones cut the string into new fragments (ours memoized on the whole string)
    "unclosed interpolations in an indented string": "'''x${",
    "closed and unclosed interpolations in an indented string": "'''x${a}${",
    "interpolations with braces in an indented string": "'''x${{a}${",
    "interpolations with nested braces in an indented string": "''\\ ${ {a} ${",
    "interpolations after an escaped dollar": "''${ a${{b}${",
  });
});
