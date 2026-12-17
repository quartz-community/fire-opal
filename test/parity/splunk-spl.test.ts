import { describe } from "vitest";
import { splunkSpl } from "../../src/languages/splunk-spl";
import { growth } from "../growth-helper";
import { PIECES } from "./splunk-spl-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "splunk-spl",
  grammar: splunkSpl,
  pieces: PIECES,
  files: corpus("splunk-spl"),
  cases: 10000,
});

describe("splunk-spl: linear on long repeated input", () => {
  growth("splunk-spl", {
    // no closing quote: each `"` escapes the next one, so every `"` starts a string whose body
    // runs to the end of the text (Prism: 1.4 s at 64k characters; the body scans are memoized)
    "quotes, each escaping the next": '"\\',
    // strings that close on the next unit's quote
    "strings with an escaped quote": '"\\"',
    // each comment's body ends at the next opener's quote, which no `)` follows
    "comment openers with escaped quotes": '`comment("\\"',
    // function and property look from `(` and `=` back to the run before them
    "names before parentheses": "a(",
    "names before spaced equals": "a = ",
  });
});
