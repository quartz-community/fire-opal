import { describe } from "vitest";
import { bbj } from "../../src/languages/bbj";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./bbj-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "bbj", grammar: bbj, pieces: PIECES, files: corpus("bbj"), cases: 10000 });

// Strings that swallow the comment running to the line's end: quadratic in Prism (each rematch
// searches the comment again and runs `.*` to the line's end), linear here (docs/languages/bbj.md,
// "Growth").
describe("BBj: tokenizing time grows linearly", () => {
  growth("bbj", {
    "strings swallowing a comment to the line's end": '"rem "',
    "strings after a word swallowing a comment": 'x"rem "',
    "unclosed single quotes before strings over comments": "'\"rem a",
    "strings holding a single quote and a comment": "\"'rem ",
    "strings over comments, then a single quote": '"rem "\'',
    // escaped quotes on one line: every quote starts a scan over the rest (memoized per quote)
    "escaped quotes on one line": '\\"',
  });
});
