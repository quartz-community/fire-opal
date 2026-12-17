import { describe } from "vitest";
import { abnf } from "../../src/languages/abnf";
import { growth } from "../growth-helper";
import { PIECES } from "./abnf-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "abnf", grammar: abnf, pieces: PIECES, files: corpus("abnf"), cases: 10000 });

// Prism's rematch cascades (quadratic there): each string swallows the comment that starts
// inside it, and the comment is matched again on the rest of the line
describe("abnf growth", () => {
  growth("abnf", {
    "strings holding a ;": '"a;"',
    "prefixed strings holding a ;": '"%s;"',
    "a < before strings holding a ;": '<";">',
    "strings holding a ; and a <": '";<"',
  });
});
