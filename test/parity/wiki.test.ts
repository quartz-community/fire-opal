import { describe } from "vitest";
import { wiki } from "../../src/languages/wiki";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./wiki-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "wiki", grammar: wiki, pieces: PIECES, files: corpus("wiki"), cases: 10000 });

// docs/languages/wiki.md has the timings, ours and Prism's
describe("wiki: tokenizing time grows linearly", () => {
  growth("wiki", {
    // long runs matched a few characters at a time: a run is counted up to what the match needs
    "a run of tildes": "~",
    "a run of quotes": "'",
    // emphasis whose longest group has no close: the search for one is memoized per length
    "bold italic closed as italic": "'''''a'' ",
    // <nowiki>, <pre> and <source> without their close: the search for it is memoized
    "unclosed <pre>": "<pre>a",
    "unclosed <pre> with attributes": "<pre x",
    // links, templates and parameters without a close, and cells without a `|`
    "unclosed links": "[[a",
    "unclosed parameters": "{{{",
    "bangs without a cell": "!!a",
  });
});
