import { describe } from "vitest";
import { gettext } from "../../src/languages/gettext";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./gettext-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gettext",
  grammar: gettext,
  pieces: PIECES,
  files: corpus("gettext"),
  cases: 10000,
});

describe("gettext: tokenizing time grows linearly", () => {
  // Prism is quadratic on the first two (docs/languages/gettext.md, "Growth"): rematch cascades
  // of strings swallowing comments. The last two start a string scan at every quote that runs to
  // the end of the text (memoized here).
  growth("gettext", {
    "a comment's quote, then a quote on the next line": '#"\n"',
    "a quote and comments of two kinds": '"#.\n#|"',
    "unclosed strings across lines": '"\n#',
    "a quote and an escape at the end": '"\\',
  });
});
