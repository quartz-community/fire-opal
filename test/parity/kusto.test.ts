import { describe } from "vitest";
import { kusto } from "../../src/languages/kusto";
import { growth } from "../growth-helper";
import { PIECES } from "./kusto-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "kusto",
  grammar: kusto,
  pieces: PIECES,
  files: corpus("kusto"),
  cases: 10000,
});

describe("kusto: linear where Prism is quadratic", () => {
  growth("kusto", {
    // every quote escaped: each quote's string runs to the end of the line, unclosed
    "double-quoted strings whose quotes are escaped": '"\\',
    "single-quoted strings whose quotes are escaped": "'\\",
    "both quotes escaped": "\"\\'\\",
    "an escaped quote before the other quote": "\\\"'",
    "single quote, double quote, backslash": "'\"\\",
    "double quote, single quote, backslash": "\"'\\",
    // a rematch cascade: each string swallows the line comment that starts inside it
    "double-quoted strings around a comment opener": '"//"',
    "single-quoted strings around a comment opener": "'//'",
    "double-quoted strings around a comment opener, spaced": '"//" ',
  });
});
