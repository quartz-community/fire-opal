import { describe } from "vitest";
import { growth } from "../growth-helper";
import { fortran } from "../../src/languages/fortran";
import { PIECES } from "./fortran-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "fortran",
  grammar: fortran,
  pieces: PIECES,
  files: corpus("fortran"),
  cases: 10000,
});

// Rematch cascades: the string from each `"` (or `'`) continues over `&` + line break and `!…`
// comment lines to the end of the text; the greedy comment that starts one character earlier
// swallows it, and strings and quoted numbers are searched again from there to the end. Prism is
// quadratic on them; ours memoizes both searches on the whole text (see docs/languages/fortran.md).
describe("fortran: tokenizing time grows linearly", () => {
  growth("fortran", {
    '&\\n!"&\\n repeated': '&\n!"&\n',
    "'&\\n!\"&\\n repeated": "'&\n!\"&\n",
    "&\\n  !'&\\n repeated": "&\n  !'&\n",
    "!z'1&\\n&\\n repeated": "!z'1&\n&\n",
    '&\\r\\n&\\n!" repeated': '&\r\n&\n!"',
  });
});
