import { describe } from "vitest";
import { dataweave } from "../../src/languages/dataweave";
import { growth } from "../growth-helper";
import { PIECES } from "./dataweave-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "dataweave",
  grammar: dataweave,
  pieces: PIECES,
  files: corpus("dataweave"),
  cases: 10000,
});

// Inputs where tokenizing grows faster than the text in Prism (or did in ours before a fix) and
// ours must stay linear (times in docs/languages/dataweave.md, "Growth").
describe("DataWeave: tokenizing time grows linearly", () => {
  growth("dataweave", {
    // each regex swallows the line comment that starts at its closing `/`; the rematch then runs
    // `url` and `mime-type` over the rest of the line (ours jumps to `:` and the MIME words)
    "regexes swallowing line comments": "/a/",
    // one unclosed string, every later quote escaped: each quote's scan runs to the end (memo)
    "unclosed strings with escaped quotes": '"\\',
    "unclosed single-quoted strings with escaped quotes": "'\\",
    // one line of escaped slashes: each `/`'s regex scan runs to the line's end (memo)
    "unclosed regexes with escaped slashes": "/\\",
  });
});
