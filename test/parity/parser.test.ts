import { describe } from "vitest";
import { parser } from "../../src/languages/parser";
import { growth } from "../growth-helper";
import { PIECES } from "./parser-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "parser",
  grammar: parser,
  pieces: PIECES,
  files: corpus("parser"),
  cases: 10000,
});

describe("parser: tokenizing time grows linearly", () => {
  // docs/languages/parser.md, "Growth": rematch cascades probed by hand where Prism is quadratic
  // (expressions against markup's greedy tags, doctypes and style elements), and unclosed
  // expressions and strings, whose scans are memoized
  growth("parser", {
    "unclosed expressions before <style>": "(a<style>)",
    "tags without a > around (": "<a (",
    "unclosed expressions before tags without a >": "(<a ",
    "unclosed expressions in attribute values": '<a b="(',
    "unclosed expressions before doctypes": "(<!DOCTYPE ",
    "expressions across tags with ( in attribute values": '(<x y="(")',
    "unclosed expressions": "(",
    "expressions nested too deep": "(((",
    "unclosed expressions with quotes": '("',
  });
});
