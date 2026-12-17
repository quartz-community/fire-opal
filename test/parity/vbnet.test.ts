import { describe } from "vitest";
import { vbnet } from "../../src/languages/vbnet";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./vbnet-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "vbnet",
  grammar: vbnet,
  pieces: PIECES,
  files: corpus("vbnet"),
  cases: 10000,
});

// Rematch cascades: quadratic in Prism, linear here (docs/languages/vbnet.md, "Growth").
describe("VB.NET: tokenizing time grows linearly", () => {
  growth("vbnet", {
    // each string `"'"` swallows the `'` comment that runs to the line's end; the `!`/`REM`
    // comment search then runs again on every rest (memoized on the whole text)
    "strings swallowing a tick comment": "\"'",
    "strings over bang and tick comments": '"!"\'',
    "strings after a word swallowing a tick comment": 'x"\'"',
    "quote runs before a tick comment": '"""\'',
    "strings, doubled quotes and a bang comment": 'x"!"MID$"x"""',
    // inside one doc comment, Prism's markup tag regex tries every `<` and scans the line's rest
    "doc comments with an open attribute": "''' <a href=\"",
    // the same with unclosed tags (found by the growth search)
    "doc comments with unclosed tags": "1e''' <unclosed",
  });
});
