import { describe } from "vitest";
import { keyman } from "../../src/languages/keyman";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./keyman-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "keyman",
  grammar: keyman,
  pieces: PIECES,
  files: corpus("keyman"),
  cases: 10000,
});

describe("keyman growth", () => {
  growth("keyman", {
    // Prism's rematch cascades (quadratic there): a virtual key swallows a string or a comment
    // that the earlier patterns had matched across it, and they are matched again on the rest
    "virtual keys holding the other quote": `[ '"' ]`,
    "virtual keys holding a comment, then a quote": `[ "c "]'`,
    "tight virtual keys holding a comment, then a quote": `['c ']"`,
    "virtual keys before an unclosed key": `[ 'a' ]["`,
    // long `[` scans (spaces, modifiers), each tried once
    "long space runs in virtual keys": `[${" ".repeat(70)}K_A]`,
    "many modifiers before no key": `[${"ALT ".repeat(30)}`,
  });
});
