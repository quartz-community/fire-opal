import { describe } from "vitest";
import { haskell } from "../../src/languages/haskell";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./haskell-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "haskell",
  grammar: haskell,
  pieces: PIECES,
  files: corpus("haskell"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (or where ours did), and ours must stay
// linear (Prism's times in docs/languages/haskell.md, "Growth").
describe("Haskell: tokenizing time grows linearly", () => {
  growth("haskell", {
    // a qualified chain without a name after it: Prism's regex walks the rest of the chain again
    // from every part (hvariable), ours once
    "qualified chains without a name": "A.A.",
    // a name after a prime inside the chain is a match that cuts a new fragment: the rest of the
    // chain is walked again in each one (memoized on the whole text)
    "chains with primed names": "A'b.",
    "chains of parts and primed names": "A.A'b.",
    // char literals cut a long name into one-letter fragments: a walk in the whole text would scan
    // the rest of the name from each one
    "names cut by char literals": "T'",
    "names cut by digit char literals": "A'1'",
    // an unclosed block comment: Prism's lazy body scans to the end at each `{-`
    "strings and block comment openers": '"{-',
    "block comment openers and char quotes": "{-'",
    "char literals and block comment openers": "'a'{-",
    "keywords and block comment openers": "do{-",
    "qualified names and block comment openers": "Foo.bar{-",
    "a line comment and a block comment opener in a string": '"--x\n{-',
    // unclosed strings whose quotes are escaped: Prism's greedy string scans to the end of the
    // text from each `"`, ours once (the string scan is memoized on the whole text)
    "unclosed strings with escaped quotes": '"\\',
  });
});
