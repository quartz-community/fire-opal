import { describe } from "vitest";
import { moonscript } from "../../src/languages/moonscript";
import { growth } from "../growth-helper";
import { PIECES } from "./moonscript-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "moonscript",
  grammar: moonscript,
  pieces: PIECES,
  files: corpus("moonscript"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/moonscript.md, "Growth").
describe("MoonScript: tokenizing time grows linearly", () => {
  growth("moonscript", {
    // a long bracket that never closes: Prism's lazy body scans to the end at each `[`
    "long bracket openers, unclosed": "[[",
    "level-1 long bracket openers, unclosed": "[=[",
    "level-2 and level-0 openers": "[==[[[",
    "long brackets with a wrong-level closer": "[[]=]",
    "long bracket openers and single quotes": "[['",
    "single quotes and long bracket openers": "'[[",
    "double quotes and long bracket openers": '"[[',
    "long bracket openers and double quotes": '[["',
  });
});
