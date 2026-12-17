import { describe } from "vitest";
import { inform7 } from "../../src/languages/inform7";
import { growth } from "../growth-helper";
import { PIECES } from "./inform7-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "inform7",
  grammar: inform7,
  pieces: PIECES,
  files: corpus("inform7"),
  cases: 10000,
});

describe("inform7 growth", () => {
  // Prism is linear on these too: guards for the lookups (no pattern may scan to the end of the
  // text once per opener)
  growth("inform7", {
    // a `[` whose bracket never closes: the greedy comment finds brackets by lookup
    "unclosed brackets": "[a",
    // strings that a later bracket would swallow, and quotes that never pair
    "strings in brackets": '"[a"]',
    "unclosed comments around strings": '[ "x" ',
  });
});
