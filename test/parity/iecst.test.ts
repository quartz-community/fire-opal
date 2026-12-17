import { describe } from "vitest";
import { iecst } from "../../src/languages/iecst";
import { growth } from "../growth-helper";
import { PIECES } from "./iecst-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "iecst",
  grammar: iecst,
  pieces: PIECES,
  files: corpus("iecst"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows faster than the text and ours must stay linear (Prism's
// times in docs/languages/iecst.md, "Growth").
describe("IEC ST: tokenizing time grows linearly", () => {
  growth("iecst", {
    // each string swallows the line comment that starts inside it, and the comment is matched
    // again on the rest of the line: its end is looked up
    "strings holding //": '"//";',
    "single-quoted strings holding //": "'//';",
    // an unclosed block comment after each string: its closer is looked up, its opener is in a
    // table
    "strings before an unclosed {": '"{',
    "strings before an unclosed (*": "'(*",
    "strings before an unclosed /*": '"/*',
    // a closed comment inside each string
    "strings holding {}": '"{}"',
    "strings holding (*)": '"(*)',
  });
});
