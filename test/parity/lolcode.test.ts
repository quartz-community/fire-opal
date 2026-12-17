import { describe } from "vitest";
import { lolcode } from "../../src/languages/lolcode";
import { PIECES } from "./lolcode-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";
import { growth } from "../growth-helper";

paritySuite({
  prism: "lolcode",
  grammar: lolcode,
  pieces: PIECES,
  files: corpus("lolcode"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (docs/languages/lolcode.md, "Growth").
describe("lolcode: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("lolcode", {
    // unclosed strings ending at a `:` before the next quote: every quote scans to the end
    '":': '":',
    ':"': ':"',
    // a block comment whose closes have no space before them
    "OBTW xTLDR ": "OBTW xTLDR ",
    // strings that swallow line comments (rematch cascade)
    '"BTW "': '"BTW "',
  });
});
