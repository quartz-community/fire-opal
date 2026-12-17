import { describe } from "vitest";
import { cshtml } from "../../src/languages/cshtml";
import { growth } from "../growth-helper";
import { PIECES } from "./cshtml-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cshtml",
  grammar: cshtml,
  pieces: PIECES,
  files: corpus("cshtml"),
  cases: 10000,
});

describe("cshtml: tokenizing time grows linearly", () => {
  growth("cshtml", {
    // one directive whose C# has an HTML region at every `<a:>`: each tag is both another tag
    // and a nested element (`a:\b` doesn't hold before `>`), and no closing tag follows. Prism
    // is exponential (800 characters: 42 s); each region searched the rest of the text until
    // the failed states were kept per name for the whole text
    "HTML regions of a name ending in a colon": "@using <a:>",
    // tags without a `>` (attribute names hold `<`) in one directive's C#: each `<` started a
    // region whose tags' attributes were scanned to the end of the line (Prism is quadratic too)
    "unclosed tags in C#": "@using <a b ",
    "unclosed tags with inline C# values in C#": '@using <a b="@x ',
  });
});
