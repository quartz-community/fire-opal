import { describe } from "vitest";
import { visualBasic } from "../../src/languages/visual-basic";
import { growth } from "../growth-helper";
import { PIECES } from "./visual-basic-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "visual-basic",
  grammar: visualBasic,
  pieces: PIECES,
  files: corpus("visual-basic"),
  cases: 10000,
});

describe("visual-basic: tokenizing time grows linearly", () => {
  // docs/languages/visual-basic.md, "Growth": scans that run to the end of the text (a comment
  // or directive continued over every line, a string without its closing quote), started again
  // after each greedy match that swallows them; memoized, and jumping between line breaks and
  // quotes
  growth("visual-basic", {
    "strings swallowing comments continued over every line": "\"' _\n",
    "directives continued over every line": "#If _\n",
    "strings swallowing continued directives": '"#If _\n',
    "doubled quotes without a closing one": '"x""',
    "curly quotes after straight ones": '"“',
    "comments continued over every line with CRLF": "' a _\r\n",
  });
});
