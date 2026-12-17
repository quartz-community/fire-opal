import { describe } from "vitest";
import { t4vb } from "../../src/languages/t4-vb";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./t4-vb-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "t4-vb",
  grammar: t4vb,
  pieces: PIECES,
  files: corpus("t4-vb"),
  cases: 10000,
});

// Unclosed blocks: quadratic in Prism (its `block` regex scans to the end from every `<#`), linear
// here (docs/languages/t4-vb.md, "Growth").
describe("T4 (VB): tokenizing time grows linearly", () => {
  growth("t4-vb", {
    "unclosed block openers": "<#",
    "unclosed block openers with a quote": '<#"',
    "unclosed expression openers with a quote": '<#="',
    "unclosed directives with an open attribute value": '<#@ a="',
  });
});
