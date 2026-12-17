import { describe } from "vitest";
import { falseGrammar } from "../../src/languages/false";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./false-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "false",
  grammar: falseGrammar,
  pieces: PIECES,
  files: corpus("false"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (its regexes retry from every start);
// ours has to stay linear.
describe("false: growth", () => {
  growth("false", {
    // `\d+\`` tried at every digit of a run without a backtick
    "digits without a backtick": "1",
    // `\{[^}]*\}` tried at every `{`, each scanning to the end
    "unclosed comments": "{",
    "character codes before unclosed comments": "'{",
    "strings and unclosed comments": '"{',
    "unclosed comments and strings": '{"',
  });
});
