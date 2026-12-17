import { describe } from "vitest";
import { nasm } from "../../src/languages/nasm";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./nasm-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "nasm", grammar: nasm, pieces: PIECES, files: corpus("nasm"), cases: 10000 });

// Inputs where Prism's tokenizing grows faster than the text and ours must stay linear (Prism's
// times in docs/languages/nasm.md, "Growth").
describe("NASM: tokenizing time grows linearly", () => {
  growth("nasm", {
    // `label` and `section` (`(^\s*)…`, `m`): from every line start, `\s*` runs over all the
    // whitespace after it (ours goes from a `:`, or on after the first non-space character)
    "lines of whitespace only": "  \n",
    "CRLF lines of tabs": "\t\r\n",
    // every later quote escaped: each quote's string scanned to the end of the line (memoized)
    "escaped double quotes": '\\"',
    "escaped single quotes": "\\'",
    "escaped backticks": "\\`",
    // a failing string scan passes over the strings after it, each match a new fragment
    // (memoized on the whole text)
    "strings between escaped quotes": "'a'\\\"",
    "labels between escaped quotes": '\\"x:',
  });
});
