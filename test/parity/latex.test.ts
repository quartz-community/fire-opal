import { describe } from "vitest";
import { latex } from "../../src/languages/latex";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./latex-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "latex",
  grammar: latex,
  pieces: PIECES,
  files: corpus("latex"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/latex.md, "Growth").
describe("LaTeX: tokenizing time grows linearly", () => {
  growth("latex", {
    // an environment that never closes: Prism's lazy body scans to the end at each `\begin`
    "verbatim environments, unclosed": "\\begin{verbatim}",
    "equation environments, unclosed": "\\begin{equation}",
    // `\(` and `\[` without their closers
    "inline math openers, unclosed": "\\(",
    "display math openers, unclosed": "\\[",
    // a `$` whose body never closes, restarted at each escaped `$`
    "escaped dollars, each opening a body that never closes": "\\$",
    "escaped dollars and inline math": "\\$\\(\\)",
    "inline math openers and escaped dollars": "\\(\\$",
    // an argument without its closing brace or bracket
    "cite arguments, unclosed": "\\cite{",
    "cite options, unclosed": "\\cite[x",
    "url arguments, unclosed": "\\url{",
    "section options, unclosed": "\\section[",
    "starred verbatim closed without the star": "\\begin{verbatim*}\\end{verbatim}",
  });
});
