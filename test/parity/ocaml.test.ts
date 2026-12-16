import { describe } from "vitest";
import { ocaml } from "../../src/languages/ocaml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./ocaml-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ocaml",
  grammar: ocaml,
  pieces: PIECES,
  files: corpus("ocaml"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/ocaml.md, "Growth").
describe("OCaml: tokenizing time grows linearly", () => {
  growth("ocaml", {
    // unclosed quoted strings: Prism's lazy body scans to the end of the text from each `{a|`,
    // ours looks the `|a}` up
    "unclosed quoted strings": "{a|",
    "unclosed quoted strings and string quotes": '{a|"',
    "unclosed quoted strings and comment openers": "{a|(*",
    // strings holding a comment opener, the next one unclosed
    "comment openers and string quotes": '(*"',
    "string quotes and comment openers": '"(*',
    // one unclosed string whose quotes are all escaped: Prism's string scans to the end of the
    // text from each `"`, ours once (the scan is memoized)
    "unclosed strings with escaped quotes": '"\\',
  });
});
