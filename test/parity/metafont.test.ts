import { describe } from "vitest";
import { metafont } from "../../src/languages/metafont";
import { growth } from "../growth-helper";
import { PIECES } from "./metafont-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "metafont",
  grammar: metafont,
  pieces: PIECES,
  files: corpus("metafont"),
  cases: 10000,
});

// Prism's rematch cascades (quadratic there): each string swallows the comment that starts
// inside it, and the comment is matched again on the rest of the line
describe("metafont growth", () => {
  growth("metafont", {
    "strings holding a %": '"%"',
    "strings holding a ; and a %": '";%"',
    "a string holding a % before a line break": '"%\n"',
  });
});
