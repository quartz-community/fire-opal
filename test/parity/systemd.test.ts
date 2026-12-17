import { describe } from "vitest";
import { systemd } from "../../src/languages/systemd";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./systemd-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "systemd",
  grammar: systemd,
  pieces: PIECES,
  files: corpus("systemd"),
  cases: 10000,
});

// Prism is quadratic on these (docs/languages/systemd.md): every `=` (in a value or in a comment
// line) starts a value whose line continuation runs through all the comment lines after it, to
// the end of the text. Ours walks each chain of comment lines once (`commentLines`), so it has to
// stay linear.
describe("systemd: linear where Prism is quadratic", () => {
  growth("systemd", {
    "continuation before a cut comment line": "=a \\\n#",
    "continuation before comment lines": "=a \\\n# c",
    "comment lines with an = and a continuation": "#=\\\n",
    "continuation before a section": "=a\\\n[s]\n",
    "quoted value before a continuation": '= "\\\\" \\\n# "',
  });
});
