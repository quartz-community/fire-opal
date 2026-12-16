import { describe } from "vitest";
import { vim } from "../../src/languages/vim";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./vim-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "vim", grammar: vim, pieces: PIECES, files: corpus("vim"), cases: 10000 });

describe("vim: linear where Prism is quadratic", () => {
  growth("vim", {
    // the `"` before each `'\"'` fails only at the end of the line, from every new fragment
    // (memoized on the whole text here)
    "escaped quotes between single-quoted strings": "\\\"'",
    // every `"` is escaped: each scan reaches the end of the line (memoized)
    "escaped double quotes": '\\"',
    // no `'` in the text: each fragment after a string would search it to the end (by lookup)
    "double-quoted strings and no apostrophe": '"a" ',
    "single-quoted strings and no double quote": "'a' ",
  });
});
