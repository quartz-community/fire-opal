import { describe } from "vitest";
import { growth } from "../growth-helper";
import { awk } from "../../src/languages/awk";
import { PIECES } from "./awk-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "awk", grammar: awk, pieces: PIECES, files: corpus("awk"), cases: 10000 });

// Escaped slashes on one line without a closing `/`: a backslash may stand before a regex (it is
// neither a word character, a space nor `)`), so every `\/` starts a regex whose body runs to the
// end of the line and fails. Prism is quadratic; ours memoizes the body scan.
describe("awk: tokenizing time grows linearly", () => {
  growth("awk", {
    "\\/ repeated": "\\/",
    "=\\/ repeated": "=\\/",
    "\\/\\\\ repeated": "\\/\\\\",
  });
});
