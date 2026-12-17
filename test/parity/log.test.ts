import { describe } from "vitest";
import { log } from "../../src/languages/log";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./log-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "log", grammar: log, pieces: PIECES, files: corpus("log"), cases: 10000 });

// Prism is quadratic on the first seven (docs/languages/log.md): on one long line, every
// `aError:` is an exception candidate whose `.*` runs to the end of the line before the
// candidate fails for want of a stack line. Ours finds line ends by lookup and keeps, per text,
// each candidate's result and the way to the next one that matches.
describe("log: linear where Prism is quadratic", () => {
  growth("log", {
    "summaries on one line": "aError: ",
    "summaries with an unclosed quote": 'aError: "',
    "quotes before summaries": '"aError: ',
    "paths, summaries and quotes": ' /a aError: "',
    "single quotes before summaries": "'aError: \"",
    "parenthesized paths before summaries": '(/a"aError: ',
    // every quote opens a string whose escapes run to the line's end and then fail
    "escaped quotes of both kinds": "\\\"\\'",
    // linear in Prism too: candidates that fail must not be tried again by every search
    "unclosed strings": '"\\\\',
    "single quotes": "'a",
    "paths before quotes": '/a"',
    "drive letters": "C:\\\\",
    "stack lines": "aException:\n...\n",
    properties: "] a: ",
  });
});
