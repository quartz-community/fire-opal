import { describe } from "vitest";
import { purescript } from "../../src/languages/purescript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./purescript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "purescript",
  grammar: purescript,
  pieces: PIECES,
  files: corpus("purescript"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically, and ours must stay linear (Prism's times in
// docs/languages/purescript.md, "Growth"). The scans come from Haskell's matchers (memoized
// there); the PureScript-only patterns (`∀`, Unicode symbols) are mixed in.
describe("PureScript: tokenizing time grows linearly", () => {
  growth("purescript", {
    // an unclosed block comment after a `∀` keyword or a Unicode symbol operator: Prism's lazy body
    // scans to the end at each `{-`
    "foralls and block comment openers": "∀{-",
    "Unicode symbols and block comment openers": "→{-",
    "block comment openers and foralls": "{-∀",
    "strings and block comment openers": '"{-',
    // unclosed strings whose quotes are escaped (Haskell's string scan, memoized on the whole text)
    "unclosed strings with escaped quotes": '"\\',
    // qualified chains: Prism walks the rest of the chain again from every part
    "qualified chains without a name": "A.A.",
    "chains with primed names": "A'b.",
  });
});
