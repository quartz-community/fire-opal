import { describe, expect, it } from "vitest";
import { nix } from "../../src/languages/nix";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./nix-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "nix", grammar: nix, pieces: PIECES, files: corpus("nix"), cases: 10000 });

// A whole input that is one string (256 characters and more): the text the Nix grammar runs on
// and the string's content (the interpolation's text) are the same text, so their scans share one
// index. Bodies that keep the string open to the end, with interpolations, escapes and braces.
const DOUBLE_BODY = [
  "${a}",
  "${",
  "${ {a} }",
  "\\{a}",
  "{",
  "}",
  "\\\\",
  '\\"',
  "\\$",
  "a ",
  "\n",
  "'",
  "''",
];
const INDENTED_BODY = [
  "${a}",
  "${",
  "${ {a} }",
  "\\{a}",
  "{",
  "}",
  "'''",
  "''${",
  "''\\",
  "a ",
  "\n",
  "'",
  '"',
];

const GROUPS = ["\\{a}", "{a}", "\\{a\\b}", "a"];

describe("Nix: tokens are Obsidian's on a whole input that is one string", () => {
  it("double-quoted and indented strings of 256 characters and more", () => {
    const random = rng(0x6e6978);
    for (let n = 0; n < 2000; n++) {
      const indented = random() < 0.5;
      const body = indented ? INDENTED_BODY : DOUBLE_BODY;
      const some = (k: number) => {
        let t = "";
        for (let i = 0; i < k; i++) t += body[Math.floor(random() * body.length)];
        return t;
      };
      // a long run of braced groups: an interpolation's body scan takes more than 64 steps
      // there (where scans are remembered), and so does the string's when the groups hold escapes
      let run = "";
      const groups = 70 + Math.floor(random() * 60);
      for (let i = 0; i < groups; i++) run += GROUPS[Math.floor(random() * GROUPS.length)];
      let text = some(Math.floor(random() * 6)) + run + some(Math.floor(random() * 40));
      while (text.length < 256) text += some(1);
      text = indented ? `''${text}''` : `"${text}"`;
      const r = compareLanguage(text, nix, "nix");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically, or where ours did, and ours must stay
// linear (times in docs/languages/nix.md, "Growth").
describe("Nix: tokenizing time grows linearly", () => {
  growth("nix", {
    // a function name searched to the end of the text for each alternative (`foldl'` by indexOf)
    // after every match: one pass over the words now
    "function names and foldl' after paths": "<nixpkgs>foldl'",
    "function names after quotes": "'dirOf",
    // unclosed strings whose quotes are escaped: Prism's greedy string scans to the end from
    // each `"`, ours once (memoized)
    "unclosed strings with escaped quotes": '"\\',
    // unclosed block comments and strings: Prism's lazy body scans to the end at each `/*`
    "strings and block comment openers": '"/*',
    "block comment openers and strings": '/*"',
    "indented strings and block comment openers": "''/*",
    "strings, line comments": '"#"',
    // digits before letters: Prism's `\b\d+\b` tries each digit run again
    "digits before letters": "1a",
    // one long indented string (its escapes never close it): unclosed `${` scan to the end in
    // Prism, and closed ones cut the string into new fragments (ours memoized on the whole string)
    "unclosed interpolations in an indented string": "'''x${",
    "closed and unclosed interpolations in an indented string": "'''x${a}${",
    "interpolations with braces in an indented string": "'''x${{a}${",
    "interpolations with nested braces in an indented string": "''\\ ${ {a} ${",
    "interpolations after an escaped dollar": "''${ a${{b}${",
  });
});
