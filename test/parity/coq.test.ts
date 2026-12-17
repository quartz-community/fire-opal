import { describe } from "vitest";
import { coq } from "../../src/languages/coq";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./coq-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "coq", grammar: coq, pieces: PIECES, files: corpus("coq"), cases: 10000 });

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/coq.md, "Growth").
describe("Coq: tokenizing time grows linearly", () => {
  growth("coq", {
    // an attribute opener inside each comment: Prism's attribute regex scans from every `#[`
    // through the comments after it to the end of the text; ours memoizes the scan
    "attribute openers inside comments": "(* #[ *)1_000",
  });
});
