import { describe } from "vitest";
import { turtle } from "../../src/languages/turtle";
import { growth } from "../growth-helper";
import { PIECES } from "./turtle-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "turtle",
  grammar: turtle,
  pieces: PIECES,
  files: corpus("turtle"),
  cases: 10000,
});

// Inputs where Prism grows faster than linear (docs/languages/turtle.md) and ours doesn't.
describe("turtle: linear growth", () => {
  growth("turtle", {
    "unclosed strings with escaped quotes": "'a\\'",
    "unclosed double-quoted strings with escaped quotes": '"a\\"',
    "a long string swallowing a short one": '"""a"',
    "a long single-quoted string swallowing a short one": "'''a'",
    "escaped quotes before a long string": '\\"""',
    "a short string before a long one": '"\\"""',
    "a long string with escaped quotes": '"""\\""',
    "a url opener before a long string": "<'''",
  });
});
