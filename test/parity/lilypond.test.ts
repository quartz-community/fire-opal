import { describe } from "vitest";
import { lilypond } from "../../src/languages/lilypond";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./lilypond-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "lilypond",
  grammar: lilypond,
  pieces: PIECES,
  files: corpus("lilypond"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/lilypond.md, "Growth").
describe("LilyPond: tokenizing time grows linearly", () => {
  growth("lilypond", {
    // an unclosed Scheme expression: Prism's regex scans it to the end from every `#(` (ours
    // memoizes the expression's scan at every unit start, on the whole text)
    "unclosed expressions": " #(a",
    "unclosed expressions holding a string opener": ' #("',
    "unclosed expressions after a string opener": '" #(a',
    "unclosed expressions holding strings": '" #("',
    "unclosed expressions after a line break and a quote": '"\n#(',
    "unclosed expressions holding a comment opener": ' #(;"',
    "unclosed expressions holding an unclosed #{": " #(#{",
    "unclosed expressions holding #{ and a quote": ' #(#{ "',
    "unclosed expressions after an unclosed block comment": '%{ #("',
    "unclosed expressions holding an escaped string": '=#("\\',
    // strings whose quotes are escaped: each string scanned to the end
    "unclosed strings with escaped quotes": '"\\',
    "escaped quotes": '\\"',
    // unclosed block comments: Prism's lazy `[\s\S]*?%\}` scans to the end from every `%{`
    "unclosed block comments": "%{ ",
  });
});
