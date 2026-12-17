import { describe, expect, it } from "vitest";
import { puppet } from "../../src/languages/puppet";
import { growth } from "../growth-helper";
import { PIECES } from "./puppet-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "puppet",
  grammar: puppet,
  pieces: PIECES,
  files: corpus("puppet"),
  cases: 10000,
});

describe("Puppet: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/puppet.md, "Growth"): ours has to stay linear
  growth("puppet", {
    // `@(` is part of a tag: every start reads the same run of tag characters
    "heredoc starts": "@(",
    "heredoc starts with a tag": "@(a",
    "unclosed heredocs": "@(a)\n",
    "unclosed heredocs of two tags": "@(a)\n@(b)\n",
    "unclosed quoted heredocs before strings": '@("a")\n"${\'',
    "unclosed heredocs before comments": "@(a)\n#",
    "unclosed heredocs before quotes and comments": '@(a)\n"#',
    // an `@(` that never closes inside a string that swallows a comment: each rematch tries the
    // heredoc patterns again, which must not walk every failing `@(` left in the text
    "failing quoted heredoc openers in a string/comment cascade": '@("#',
    "failing quoted heredoc openers closed by a quote": '@("#"',
    "failing heredoc openers in a single-quoted string/comment cascade": "@('#",
    "failing heredoc openers closed by an apostrophe": "@('#'",
    // strings whose `${` holds an unclosed quote
    "interpolations holding a quote": "\"${'",
    "interpolations holding a double quote": '${"',
    "single-quoted interpolations holding a double quote": "'${\"",
    "strings ending in a backslash": "'\\",
    // strings swallowing comments that start inside them
    "strings swallowing line comments": '"#',
    "strings swallowing block comments": '"/*',
  });
});

// Prism's own rematch cascades (docs/languages/puppet.md, "Growth"): a regex or a block comment
// swallows the start of a string (or a string the start of a regex or comment), the rematch finds
// the next one a quote or a slash earlier, and so on. The engine runs Prism's algorithm step for
// step, so these stay superlinear: the tokens must be Prism's (timings in
// docs/languages/puppet.md, not tested here).
const CASCADES = [
  "= /'",
  'node /"',
  '= /"#',
  '#\n= /"',
  // regexes after `{` and `(`
  '/*"{',
  '"@(/*',
  '/*"@(',
  // block comments and strings, no regex
  '"/*/*',
  "/*'/*",
];

describe("Puppet: Prism's superlinear rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), puppet, "puppet");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
