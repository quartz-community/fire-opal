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
  });
});
