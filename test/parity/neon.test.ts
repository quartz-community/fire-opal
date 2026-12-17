import { describe } from "vitest";
import { neon } from "../../src/languages/neon";
import { growth } from "../growth-helper";
import { PIECES } from "./neon-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "neon", grammar: neon, pieces: PIECES, files: corpus("neon"), cases: 10000 });

// Prism's rematch cascades (quadratic there): each unclosed triple quote's body runs to the end of
// the text, and a string that swallows a comment or another opener is matched again after it
describe("neon growth", () => {
  growth("neon", {
    "a comment holding a triple quote": "# '''\n",
    "triple quotes of both kinds": " ''' \"\"\"\n",
    "an unclosed triple quote before a quote": '="""\n"\n',
    "list items opening triple quotes": "- '''\n- \"\n",
    "unclosed triple quotes ending in \\r": "'''\r",
  });
});
