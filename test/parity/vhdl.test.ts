import { describe } from "vitest";
import { vhdl } from "../../src/languages/vhdl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./vhdl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "vhdl", grammar: vhdl, pieces: PIECES, files: corpus("vhdl"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically (or ours did) and ours must stay linear
// (Prism's times in docs/languages/vhdl.md, "Growth").
describe("VHDL: tokenizing time grows linearly", () => {
  growth("vhdl", {
    // quoted functions: each match left a new fragment whose run of non-space characters was
    // scanned to its end again (ours was quadratic, Prism isn't)
    "quoted functions in one word": '""(',
    "quoted function calls in one word": '"a"(',
    "quote-parens in one word": '"(',
    "quoted functions holding an escape": '"a\\"(',
    // unclosed strings: each quote's body scanned to the end (Prism is quadratic)
    "strings whose quotes are escaped": '"\\"',
    "unclosed strings on one line": '"a',
    quotes: '"',
    // keywords and exponents inside one long word (Prism is quadratic)
    "a keyword repeated as one word": "in",
    "exponent letters after digits": "1e",
    "bit strings without a closing quote": 'x"F',
  });
});
