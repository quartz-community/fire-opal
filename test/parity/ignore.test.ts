import { describe } from "vitest";
import { ignore } from "../../src/languages/ignore";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./ignore-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ignore",
  grammar: ignore,
  pieces: PIECES,
  files: corpus("ignore"),
  cases: 10000,
});

// No pattern is greedy, so Prism has no rematch cascades here; these are the inputs the growth
// search flagged at 4k/16k characters (timer noise at a few milliseconds: linear at 64k-256k,
// docs/languages/ignore.md), and the long lines the comment and inner patterns scan.
describe("ignore: linear", () => {
  growth("ignore", {
    "spaces before an entry, one line": "        a",
    "negated entries ending in \\v": "\n!a\v",
    "# not at a line start": "a#",
    "unclosed [": "[a",
    "escaped [": "\\[a]",
    "trailing escaped spaces": "a\\ ",
  });
});
