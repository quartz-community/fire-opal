import { describe } from "vitest";
import { al } from "../../src/languages/al";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./al-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "al", grammar: al, pieces: PIECES, files: corpus("al"), cases: 10000 });

// Inputs where Prism's tokenizing grows faster than the text and ours must stay linear (Prism's
// times in docs/languages/al.md, "Growth").
describe("AL: tokenizing time grows linearly", () => {
  growth("al", {
    // each string swallows the line comment that starts inside it, and the comment is matched
    // again on the rest of the line: its end is looked up, not scanned
    "strings holding //": '"//";',
    "single-quoted strings holding //": "'//';",
    // an unclosed block comment after each string: its `*/` is looked up
    "strings before an unclosed /*": "'/*",
    "unclosed /* before strings": "/*'",
  });
});
