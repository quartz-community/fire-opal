import { describe, expect, it } from "vitest";
import { go } from "../../src/languages/go";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./go-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "go", grammar: go, pieces: PIECES, files: corpus("go"), cases: 10000 });

// Long string, raw string, char and comment bodies: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  "`" + "r".repeat(70),
  "`" + "r\n".repeat(40) + "`",
  "'" + "c".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Go: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x60);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, go, "go");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/go.md, "Growth").
describe("Go: tokenizing time grows linearly", () => {
  growth("go", {
    // a raw string swallows the comment that starts inside it, and the rematch runs the comment
    // patterns over the rest of the text (by lookup here)
    "raw strings opening a block comment, unclosed": "`/*",
    "raw strings holding a line comment": "`//`",
    "raw strings and block comments overlapping": "`/*`*/",
    "line comments holding a backtick": "//`\n`",
    // chars and strings swallowing comments
    "chars holding a block comment opener": "'/*'",
    "chars holding a line comment": "'//'\n",
    "strings holding a line comment": '"//"\n',
    "chars opening a block comment, unclosed": "'/*/",
    // a quote opening a char that never closes, then a string
    "quotes and apostrophes": "\"'",
  });
});

// Prism's own rematch cascades (docs/languages/go.md, "Growth"): a greedy match (a string, a raw
// string, a comment) swallows a token that ends inside the next unit, the rematch finds a token
// from the swallowed one's rest that reaches into the unit after, and so on to the end of the
// text. The engine runs Prism's algorithm step for step, so these stay quadratic (Prism is as
// quadratic, or worse): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  // a raw string or a string swallows a char that closes in the next unit
  "`'`",
  "`'",
  '"\'"',
  "'`\"",
  "\"'`",
  "`'`1.5_0",
  // clike's families: a block comment ending inside the next string, comment or raw string
  "*/*`",
  "`/*/`",
  "`//*/\n",
  "'/*/'",
  '"/*/"',
  "`/*/'",
];

describe("Go: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), go, "go");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
