import { describe } from "vitest";
import { t4Cs } from "../../src/languages/t4-cs";
import { growth } from "../growth-helper";
import { PIECES } from "./t4-cs-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "t4-cs",
  grammar: t4Cs,
  pieces: PIECES,
  files: corpus("t4-cs"),
  cases: 10000,
});

// inputs where Prism's lazy `<#…?#>` scans to the end from each opener (no `#>` after it): one
// search for `#>` answers every opener after the first
describe("t4-cs: linear where Prism is quadratic", () => {
  growth("t4-cs", {
    "blocks never closed": "<#",
    "directives never closed": "<#@",
    "expressions never closed": "<#=",
    "class features never closed": "<#+",
    "blocks with text, never closed": "<#x",
    "directives and blocks never closed": "<#@<#",
    "directives with an open value, never closed": '<#@ a="',
  });
});
