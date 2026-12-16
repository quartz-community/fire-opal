import { describe, expect, it } from "vitest";
import { swift } from "../../src/languages/swift";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./swift-pieces";

paritySuite({
  prism: "swift",
  grammar: swift,
  pieces: PIECES,
  files: corpus("swift"),
  cases: 10000,
});

// Long comment, string, raw string and interpolation bodies: the text index (texts of 256
// characters or more) and memoized scans (more than 64 steps) only exist on long texts.
const a70 = "a".repeat(70);
const LONG_PIECES = [
  ...PIECES,
  "b ".repeat(40),
  "/*" + a70,
  "/*" + a70 + "*/",
  "/* /*" + a70 + "*/ " + a70 + "*/",
  "//" + a70 + "\n",
  '"' + a70,
  '"' + a70 + '"',
  '"' + '\\"'.repeat(40) + '"',
  '"' + "\\(a)".repeat(20) + '"',
  '"' + "\\(a)".repeat(20),
  '"\\(' + a70,
  '"\\(' + "(a)".repeat(25) + ')"',
  '"""' + a70,
  '"""' + "m\n".repeat(40) + '"""',
  '"""' + '"" '.repeat(30) + '"""',
  '"""' + "\\(x)\n".repeat(15),
  '#"' + a70,
  '#"' + a70 + '"#',
  '#"' + '"x'.repeat(35) + '"#',
  '##"' + a70,
  '##"' + '"#'.repeat(35) + '"##',
  '##"' + a70 + '"##',
  '#"' + "\\#(a)".repeat(15) + '"#',
  '#"""' + a70,
  '#"""' + "r\n".repeat(40) + '"""#',
  '##"""' + '"""#\n'.repeat(15) + '"""##',
  '##"""' + "r\n".repeat(40),
  "#if " + "(a)".repeat(25),
  "#if (" + "(a)".repeat(25) + ")\n",
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Swift: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x5f);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.2) text = mutateSpaces(random, text);
      const r = compareLanguage(text, swift, "swift");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/swift.md, "Growth").
describe("Swift: tokenizing time grows linearly", () => {
  growth("swift", {
    // a block comment that never closes: Prism's search for its `*/` runs to the end at each `/*`
    "unclosed block comments": "/* a ",
    "nested openers without a close, then a quote": '/*/*"',
    // a greedy string swallows the comment that starts inside it (or the other way round), and
    // the rematch runs the other pattern over the rest
    "quotes and block comment openers": '"/*',
    "block comment openers and quotes": '/*"',
    "strings holding a block comment opener": '"/*"',
    "quotes and line comment openers": '"//',
    "triple quotes and block comment openers": '"""/*',
    "block comment openers and triple quotes": '/*"""',
    "raw string openers and line comment openers": '#"//',
    "raw strings holding a block comment opener": '#"/*"#',
    "unclosed interpolations holding a block comment opener": '"\\(/*',
    "interpolations holding a string and a block comment opener": '"\\(/*")"',
    // an interpolation that never closes holding a raw string opener
    "unclosed interpolations and raw string openers": '"\\(#"',
    "unclosed interpolations and raw multi-line openers": '"\\(#"""',
  });
});
