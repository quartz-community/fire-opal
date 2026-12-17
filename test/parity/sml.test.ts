import { describe } from "vitest";
import { sml } from "../../src/languages/sml";
import { growth } from "../growth-helper";
import { PIECES } from "./sml-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "sml", grammar: sml, pieces: PIECES, files: corpus("sml"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/sml.md, "Growth").
describe("SML: tokenizing time grows linearly", () => {
  growth("sml", {
    // every later quote escaped: each quote's string scanned to the end of the text
    "strings whose quotes are escaped": '"\\',
  });
});
