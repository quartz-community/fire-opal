import { describe } from "vitest";
import { scss } from "../../src/languages/scss";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./scss-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "scss", grammar: scss, pieces: PIECES, files: corpus("scss"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/scss.md, "Growth").
describe("SCSS: tokenizing time grows linearly", () => {
  growth("scss", {
    // unclosed strings: the greedy string is searched again after every token
    "quotes, unclosed": '"',
    "a string swallowing a block comment opener": '"/*',
    "a block comment opener and a quote": '/*"',
    "quotes of both kinds": "'\"",
    "a string after an escaped quote": '\\"',
    // at-rules that never reach `{` or `;` (memoized per position)
    "at-rules, unclosed": "@a",
    "at-rules with spaces, unclosed": "@a ",
    "at-rules with groups, unclosed": "@a(b) ",
    "at-rules with interpolations": "@a #{$b}",
    // selectors and properties that never find their `{` or `:`
    "interpolations in a selector": "a #{$b} c ",
    "interpolations, one after another": "#{$a}#{$b}",
    "words and spaces": "a b c",
    "variables, one after another": "$a$b",
    "names ending in a dash": "x-",
    "properties without a value": "a:",
    "!default": "!default ",
  });
});
