import { describe } from "vitest";
import { growth } from "../growth-helper";
import { birb } from "../../src/languages/birb";
import { PIECES } from "./birb-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "birb", grammar: birb, pieces: PIECES, files: corpus("birb"), cases: 10000 });

// Prism's string/comment rematch cascades (quadratic there: 64k characters, Prism 1.3-2.3 s):
// linear here, the string bodies memoized per quote kind
describe("growth", () => {
  growth("birb", {
    "string swallowing a line comment": '"//"; ',
    "string swallowing a block comment": '"/*"',
    "string, then a comment opener of the other kind": "\"/*'",
    "raw string swallowing a line comment": 'r"//"',
    "escaped quote before a string": '\\\'"x"',
    "escaped quote before metadata": "\\'<a>",
  });
});
