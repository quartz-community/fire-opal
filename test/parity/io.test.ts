import { describe } from "vitest";
import { io } from "../../src/languages/io";
import { growth } from "../growth-helper";
import { PIECES } from "./io-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "io", grammar: io, pieces: PIECES, files: corpus("io"), cases: 10000 });

// Prism's rematch cascades (quadratic there): each string swallows the comment that starts
// inside it, and the comment's rest is matched again on the rest of the text
describe("io growth", () => {
  growth("io", {
    "strings holding a #": '"#"',
    "strings holding a //": '"//"',
    "strings holding a /*": '"/*"',
    "strings holding a /* before an operator": '"/*"*=',
    "numbers before strings holding a #": '1.E"#"',
    "a quadruple quote before a /*": '""""/*',
    "an unclosed triple quote before a string holding a #": '""" "#',
  });
});
