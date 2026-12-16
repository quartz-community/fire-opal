import { describe } from "vitest";
import { powershell } from "../../src/languages/powershell";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./powershell-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "powershell",
  grammar: powershell,
  pieces: PIECES,
  files: corpus("powershell"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically (or worse) and ours must stay linear
// (Prism's times in docs/languages/powershell.md, "Growth").
describe("PowerShell: tokenizing time grows linearly", () => {
  growth("powershell", {
    // a string swallows the line comment that starts inside it, and the rematch runs the comment
    // patterns over the rest of the line
    "strings holding a line comment": '"#"',
    "strings holding a block comment opener": '"<#"',
    "single-quoted strings holding a block comment opener": "'<#'",
    // an unclosed block comment: Prism's lazy body scans to the end at each `<#`
    "block comment openers, unclosed": "<#",
    "block comment openers and double quotes": '<#"',
    "block comment openers and single quotes": "<#'",
    // an escaped quote: no string closes, and Prism's string regex scans to the end at each `"`
    "escaped double quotes": '`"',
    // a namespace that never closes scans to the end from each `[a`, and the `[x]` between them
    // are matches that start new fragments
    "namespace openers, unclosed": "[a[",
    "namespaces with an inner level that never closes": "[a[[x]",
    "namespaces with a non-ASCII letter inside": "[a[ſ]",
  });
});
