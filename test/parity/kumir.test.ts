import { describe } from "vitest";
import { kumir } from "../../src/languages/kumir";
import { growth } from "../growth-helper";
import { PIECES } from "./kumir-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "kumir",
  grammar: kumir,
  pieces: PIECES,
  files: corpus("kumir"),
  cases: 10000,
});

describe("kumir: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/kumir.md, "Growth"): a prolog that swallows
  // strings on one line, each rematch searching strings again
  growth("kumir", {
    "strings around prologs on one line": '"#"',
    "single-quoted strings around prologs on one line": "'#'",
    // the same cause with other tokens between the strings
    "punctuation before each string": '("#"',
    "a boolean before each string": 'да "#"',
    "names around each string": 'x "#" y',
  });
});
