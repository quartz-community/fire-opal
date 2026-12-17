import { describe } from "vitest";
import { sas } from "../../src/languages/sas";
import { growth } from "../growth-helper";
import { PIECES } from "./sas-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "sas", grammar: sas, pieces: PIECES, files: corpus("sas"), cases: 10000 });

describe("SAS: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("sas", {
    // every quote starts a string whose body takes the rest in pairs: runs of quotes, memoized
    "runs of quotes": '""""',
    // each numeric constant cuts a new fragment, and a quote in it starts a string scanned to the
    // end: memoized on the whole text, not per fragment
    "unclosed strings between numeric constants": "\"\"'a'b",
    // PROC arguments run over strings to a `;`: without one, each scanned to the end
    "PROC arguments without a ;": "proc x '\n",
    // a `*` comment needs a `;`: without one, every `*` at a line's start scanned to the end
    "statement comments without a ;": "\n*'",
    "block comments without */": "/*'",
    // OPTIONS, INPUT and FORMAT run over their characters to a `;`
    "OPTIONS without a ;": "options '\n",
    "INPUT without a ;": "input x ",
    "FORMAT without a ;": "put x y ",
    // DATALINES end at a line of `;`: without one, every `;` after each of them read again
    "DATALINES without an end": "cards;\nx\n",
    // %STR( runs to the first `)` after a character other than `%` on its line
    "%STR( without a )": " %str(a ",
  });
});
