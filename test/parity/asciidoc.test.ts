import { describe } from "vitest";
import { asciidoc } from "../../src/languages/asciidoc";
import { growth } from "../growth-helper";
import { PIECES } from "./asciidoc-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "asciidoc",
  grammar: asciidoc,
  pieces: PIECES,
  files: corpus("asciidoc"),
  cases: 10000,
});

// Prism is quadratic on all of these (each start scans to the end again); the scans are memoized
// on the whole text, so a match that cuts a new fragment doesn't start them over.
describe("AsciiDoc: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("asciidoc", {
    // a quote in an attribute list scans to its closing quote
    "attribute lists with an unclosed quote": '[\"',
    // `attributes` at each line start: the list's units run to the end
    "attribute lists at line starts without their ]": '\n["',
    "attribute lists with an unclosed nested [": "\n[a[",
    // `macro`: the target runs to a space or bracket, the attribute list to its `]`
    "macro names before a target without [": ":a",
    "macro names with hyphens": "a-b:c",
    "macro attribute lists without ]": 'a:["',
    // constrained quotes: the units run to the paragraph's end; ` _` units split on the way back
    "_ quotes without their end": "_a ",
    "* quotes without their end": "*a ",
    "' quotes without their end": "'a ",
    "backtick quotes without their end": "`a ",
    // each match cuts a new fragment, and the next quote scans the same units again
    "_ quotes between matches": "_a *b* ",
    "backtick quotes between matches": "`a *b* ",
    // unconstrained quotes: `.+?` over the lines of a paragraph to the closer
    "`` quotes without ''": "``a\n",
    "{ without }": "{a",
    "[[[ without ]]]": "[[[a",
    "<< without >>": "<<a",
    "((( without )))": "(((a",
  });
});
