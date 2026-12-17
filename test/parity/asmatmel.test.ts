import { describe } from "vitest";
import { asmatmel } from "../../src/languages/asmatmel";
import { growth } from "../growth-helper";
import { PIECES } from "./asmatmel-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "asmatmel",
  grammar: asmatmel,
  pieces: PIECES,
  files: corpus("asmatmel"),
  cases: 10000,
});

describe("asmatmel: tokenizing time grows linearly", () => {
  growth("asmatmel", {
    // every quote opens a string that a backslash keeps from closing on the next quote: each
    // scanned to the end of the line (memoized per quote; Prism is quadratic here)
    "quotes of two kinds, escaped": "\"'\\",
    "quotes of two kinds, escaped, the other first": "'\"\\",
    "backtick and quote, escaped": "`'\\",
  });
});
