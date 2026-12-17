import { describe, expect, it } from "vitest";
import { factor } from "../../src/languages/factor";
import {
  COMBINATORS,
  KERNEL,
  MATH,
  OTHER_SYNTAX,
  SEQUENCES,
} from "../../src/languages/factor-words";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./factor-pieces";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "factor",
  grammar: factor,
  pieces: PIECES,
  files: corpus("factor"),
  cases: 10000,
});

// Every word of the five word lists (random input reaches only a few of the 573): each list
// joined by spaces and line breaks (the last word ends the text), and every word with a character
// before or after it (no longer a whole word). Catches a length filter that drops the longest word.
describe("factor: every listed word", () => {
  const lists = { COMBINATORS, KERNEL, SEQUENCES, MATH, OTHER_SYNTAX };
  for (const [name, list] of Object.entries(lists)) {
    it(name, () => {
      for (const text of [
        list.join(" "),
        "\n" + list.join("\n"),
        list.map((w) => w + "x").join(" "),
        list.map((w) => "x" + w).join(" "),
        list.map((w) => w.slice(0, -1)).join(" "),
      ]) {
        const r = compareLanguage(text, factor, "factor");
        expect(r.ours).toEqual(r.theirs);
      }
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically (or worse) and ours must stay linear
// (Prism's times in docs/languages/factor.md, "Growth").
describe("Factor: tokenizing time grows linearly", () => {
  growth("factor", {
    // every quote escaped: each string scanned to the end (memoized `factor-dq`)
    "strings whose quotes are escaped": '"\\',
    // unclosed blocks: Prism's lazy `[\s\S]*?` scans to the end from every opener
    "unclosed block comments": " /* ",
    "unclosed bracket comments": " ![[ ",
    "unclosed bracket strings": " [[ ",
    "closers not followed by whitespace": " /* */x",
    "bracket closers not followed by whitespace": " [[ ]]x",
    "bracket closers of another level": " [==[ ]=]",
    // rematch cascades: a greedy match swallows tokens, the earlier patterns run again
    "strings and unclosed block comments": ' " /* ',
    "unclosed block comments and strings": ' /* "',
    "unclosed bracket strings and strings": ' [[ "',
    "strings and unclosed bracket strings": '" [[ ',
    "definitions and unclosed block comments": " : /* ",
    "unclosed block comments and definitions": " /* : ",
    "USING: and unclosed block comments": " USING: /* ",
    // `USING:` without `;`: the word loop runs to the end from every `USING:` (memoized)
    "USING: without a semicolon": " USING: a",
    "USING: with a semicolon that isn't a word": " USING: a ;x",
    // colon-syntax (greedy) cuts into the `! ` line comment, which then matches again to the end
    // of the line from each cut (the line end is looked up, not scanned)
    "definitions and line comments": " :  ! ",
    "double-colon definitions and line comments": " ::  ! ",
    "NAN: and line comments": " NAN:  ! ",
    "USING: and line comments": " USING:  ! ",
    "named definitions and line comments": " A#:  ! ",
    "words, definitions and line comments": " a :  ! ",
  });
});
