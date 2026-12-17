import { describe } from "vitest";
import { regex } from "../../src/languages/regex";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./regex-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "regex",
  grammar: regex,
  pieces: PIECES,
  files: corpus("regex"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/regex.md, "Growth").
describe("Regex: tokenizing time grows linearly", () => {
  growth("regex", {
    // char classes without their `]`: Prism scans each `[` to the end; here the first failed
    // body ends the search (it passes every later `[`)
    "char classes without a ]": "[a",
    "lone [": "[",
    "char classes whose ] is escaped": "[\\]",
    "unfinished ranges": "[a-",
    "unfinished range escapes": "[\\x4-",
  });
});
