import { describe } from "vitest";
import { dax } from "../../src/languages/dax";
import { growth } from "../growth-helper";
import { PIECES } from "./dax-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "dax", grammar: dax, pieces: PIECES, files: corpus("dax"), cases: 10000 });

describe("dax: linear on long repeated input", () => {
  growth("dax", {
    // the data-field matcher once looked for a `[` after a word character through every `[`
    // after a quote, to the end of the text, on each call (Prism is linear here)
    "quoted table names with columns": "'Sales'[Amount]",
    "quoted table names with odd columns": "'x'[é ü]COUNTROWS(",
    // each unclosed `/*` is a block comment scanned to the end of the text in Prism
    "strings around a block comment opener": '"/*"',
    "double quotes before a block comment opener": '"/*',
    "single quotes before a block comment opener": "'/*",
    "block comment openers before a single quote": "/*'",
    "doubled quotes before a block comment opener": "''\"/*",
    "spaced doubled quotes before a block comment opener": "'' \"\" /*",
    // a rematch cascade: each string swallows the line comment that starts inside it
    "strings around a line comment opener, spaced": '"--" ',
    "strings around a slash line comment opener, spaced": '"//" ',
  });
});
