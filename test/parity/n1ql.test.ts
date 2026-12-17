import { describe } from "vitest";
import { n1ql } from "../../src/languages/n1ql";
import { growth } from "../growth-helper";
import { PIECES } from "./n1ql-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "n1ql", grammar: n1ql, pieces: PIECES, files: corpus("n1ql"), cases: 10000 });

describe("n1ql growth", () => {
  growth("n1ql", {
    // unclosed strings and identifiers whose escapes run over every later quote: each quote's
    // failed scan runs to the end of the text (quadratic in Prism, memoized body scan here)
    "quotes before backslashes": "'\\",
    "double quotes before backslashes": '"\\',
    "backticks before backslashes": "`\\",
  });
});
