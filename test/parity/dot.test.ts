import { describe } from "vitest";
import { dot } from "../../src/languages/dot";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./dot-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "dot", grammar: dot, pieces: PIECES, files: corpus("dot"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/dot.md, "Growth"): a greedy ID (a string, an HTML-like ID) swallows the comment
// that starts inside it, and the rematch runs the comment pattern over the rest of the line; an
// HTML comment opener without `-->` makes every HTML-like ID scan to the end.
describe("DOT: tokenizing time grows linearly", () => {
  growth("dot", {
    "strings holding a line comment": '"//" ',
    "strings holding a block comment opener, then closers": '"/*" */',
    "HTML-like IDs holding a line comment": " <a//>",
    "HTML-like IDs holding a line comment as attribute names": "[<a//>=",
    "unclosed HTML comments": " <!--a",
    "unclosed HTML comments and quotes": '<!--"',
    "attribute values opening an HTML-like ID with a quote": ' a=<b "',
    "HTML comments holding a line comment, then a quote": '<!--//-->" ',
    "HTML-like IDs with a quoted > in a nested tag": "\t<<td a='>'>x</td>>",
  });
});
