import { describe } from "vitest";
import { psl } from "../../src/languages/psl";
import { growth } from "../growth-helper";
import { PIECES } from "./psl-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "psl", grammar: psl, pieces: PIECES, files: corpus("psl"), cases: 10000 });

// Quadratic in Prism: each unclosed heredoc's lazy line loop scans to the end of the text, and
// each quote of `"\"\"\…` starts a string that runs (over escaped quotes) to the end; ours
// memoizes both scans
describe("psl growth", () => {
  growth("psl", {
    "strings whose quotes are escaped": '"\\',
    "unclosed heredocs": "<<<A\n",
    "a quote before unclosed heredocs": '"<<<A\n',
    "a comment before unclosed heredocs": "#<<<A\n",
    "unclosed heredocs before a quote and a comment": '<<<A\n"#',
  });
});
