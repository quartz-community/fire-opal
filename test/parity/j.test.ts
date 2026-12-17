import { describe } from "vitest";
import { j } from "../../src/languages/j";
import { growth } from "../growth-helper";
import { PIECES } from "./j-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({ prism: "j", grammar: j, pieces: PIECES, files: corpus("j"), cases: 10000 });

// The growth search's REVIEWs (6 to 8 ms at its size, noise) and token-dense code: linear.
describe("j: linear growth", () => {
  growth("j", {
    "\\::u:.": "\\::u:.",
    ";::o.:": ";::o.:",
    "+/ % # ": "+/ % # ",
    "' NB. ''\\n": "' NB. ''\n",
  });
});
