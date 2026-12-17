import { describe } from "vitest";
import { growth } from "../growth-helper";
import { bro } from "../../src/languages/bro";
import { PIECES } from "./bro-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "bro", grammar: bro, pieces: PIECES, files: corpus("bro"), cases: 10000 });

// Unclosed strings on one line: every quote starts a string whose body runs to the end of the
// line (or the text) and fails. Prism is quadratic; ours memoizes the body scan per quote kind.
describe("bro: tokenizing time grows linearly", () => {
  growth("bro", {
    '"\\ repeated': '"\\',
    '"a\\ repeated': '"a\\',
    "'a\\ repeated": "'a\\",
    '"#"\' repeated': '"#"\'',
    "\"'#' repeated": "\"'#'",
    '\\#" repeated': '\\#"',
  });
});
