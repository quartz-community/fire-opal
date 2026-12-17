import { describe } from "vitest";
import { qore } from "../../src/languages/qore";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./qore-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "qore", grammar: qore, pieces: PIECES, files: corpus("qore"), cases: 10000 });

// The first five are quadratic in Prism (docs/languages/qore.md, "Growth"): an unclosed `/*` scans
// to the end at every opener, and a multi-line string swallows the comments inside it, after
// which the comments after it are searched again. The rest guard ours: escaped quotes, a quote in
// a comment (a string search from inside a token), hex runs that give back to a `\b`. Ours looks
// closes up and memoizes string bodies from quote to quote.
describe("qore: tokenizing time grows linearly", () => {
  growth("qore", {
    '"/* repeated': '"/*',
    '/*" repeated': '/*"',
    "'/* repeated": "'/*",
    "\"'/* repeated": "\"'/*",
    '"#\\n"/* repeated': '"#\n"/*',
    "'\\' repeated": "'\\'",
    "0x1- repeated": "0x1-",
    "0x- repeated": "0x-",
    "\"' repeated": "\"'",
    '#"\\n repeated': '#"\n',
  });
});
