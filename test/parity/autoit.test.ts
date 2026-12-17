import { describe } from "vitest";
import { autoit } from "../../src/languages/autoit";
import { growth } from "../growth-helper";
import { PIECES } from "./autoit-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "autoit",
  grammar: autoit,
  pieces: PIECES,
  files: corpus("autoit"),
  cases: 10000,
});

describe("autoit: tokenizing time grows linearly", () => {
  // docs/languages/autoit.md, "Growth"
  growth("autoit", {
    // Prism is quadratic: each opener's lazy body scans to the end for a closing line
    "unclosed block comments": "#cs\n",
    // strings swallowing line comments (rematches), one long line
    "strings swallowing line comments": '"a;b" ',
    "unclosed strings of both kinds on one line": "'\"a",
    "includes with doubled quotes": '#include "a""b""\n',
  });
});
