import { describe } from "vitest";
import { elm } from "../../src/languages/elm";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./elm-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "elm", grammar: elm, pieces: PIECES, files: corpus("elm"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/elm.md, "Growth").
describe("Elm: tokenizing time grows linearly", () => {
  growth("elm", {
    // a qualified chain without a name after it: Prism's regexes walk the rest of the chain again
    // from every part (hvariable, constant), ours once
    "qualified chains without a name": "A.A.",
    // an unclosed block comment: Prism's lazy body scans to the end at each `{-`
    "strings and block comment openers": '"{-',
    "block comment openers and strings": '{-"',
    "char quotes and block comment openers": "'{-",
    "block comment openers and char quotes": "{-'",
    // unclosed strings whose quotes are escaped: Prism's greedy string scans to the end of the
    // text from each `"`, ours once (the string scan is memoized on the whole text)
    "unclosed strings with escaped quotes": '"\\',
    // triple quotes then a char quote: Prism rescans for the closing `"""`
    "quadruple quotes and char quotes": '""""\'',
  });
});
