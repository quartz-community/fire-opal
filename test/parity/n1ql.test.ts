import { describe, expect, it } from "vitest";
import { KEYWORDS, WORD_OPERATORS, n1ql } from "../../src/languages/n1ql";
import { growth } from "../growth-helper";
import { PIECES } from "./n1ql-pieces";
import { corpus } from "./corpus";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({ prism: "n1ql", grammar: n1ql, pieces: PIECES, files: corpus("n1ql"), cases: 10000 });

// The fuzz pieces hold only some of the 180 keywords: the lists are compared with Prism's
// regexes word for word, so a typo in a keyword the pieces don't hold is caught too.
describe("n1ql: the word lists are Prism's", () => {
  const g = oracle().languages.n1ql as Record<string, RegExp>;
  const words = (re: RegExp, prefix: string) =>
    re.source.slice(re.source.indexOf(prefix) + prefix.length, -")\\b".length).split("|");
  it("keywords", () => {
    expect(KEYWORDS).toEqual(words(g.keyword!, "\\b(?:"));
  });
  it("word operators", () => {
    expect([...WORD_OPERATORS]).toEqual(words(g.operator!, "\\b(?:").map((w) => w.toLowerCase()));
  });
});

describe("n1ql growth", () => {
  growth("n1ql", {
    // unclosed strings and identifiers whose escapes run over every later quote: each quote's
    // failed scan runs to the end of the text (quadratic in Prism, memoized body scan here)
    "quotes before backslashes": "'\\",
    "double quotes before backslashes": '"\\',
    "backticks before backslashes": "`\\",
  });
});
