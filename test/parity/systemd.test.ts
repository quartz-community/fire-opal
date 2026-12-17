import { describe, expect, it } from "vitest";
import { systemd } from "../../src/languages/systemd";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./systemd-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "systemd",
  grammar: systemd,
  pieces: PIECES,
  files: corpus("systemd"),
  cases: 10000,
});

// Memos on long texts (256 characters or more; a scan records its positions after 128 steps):
// two scans reaching the same positions must each read back their own outcomes.
// - A quoted body and a value's loop over the same run of escaped line breaks: the quote at `"`
//   fails (`"y`), then the value at `=z` runs over the run the quote's scan recorded
//   (`systemd-quoted` and `systemd-value` are separate memos).
// - A comment chain whose last run of two or more line breaks is its first line's: the value at
//   `#=` is skipped (it starts inside a comment token), the one at the next `=` walks the same
//   chain again and has to read that line's own run back (`commentLines` records each position
//   after its own upgrade).
const PAD = "# " + "p".repeat(300) + "\n";
const MEMO_CASES: Record<string, string> = {
  "quote and value over one run": 'k=x "' + "\\\n".repeat(10) + "=z" + "\\\n".repeat(400) + '"y\n',
  "quote at the value's start": '="' + "\\\n".repeat(10) + "=z" + "\\\n".repeat(200) + '"y',
  "chain walked twice": PAD + "#=\\\n=\\\n#\n\n#",
  "chain walked twice, CRLF": PAD + "#=\\\r\n=\\\r\n;\r\n\r\n# c",
  "chain walked twice, longer": PAD + "#=\\\n=\\\n# a\n\n# b\n# c\n#",
};
describe("systemd: memos on long texts", () => {
  for (const [name, text] of Object.entries(MEMO_CASES)) {
    it(name, () => {
      const r = compareLanguage(text, systemd, "systemd");
      expect(r.ours).toBe(r.theirs);
    });
  }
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
