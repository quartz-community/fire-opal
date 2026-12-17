import { describe, expect, it } from "vitest";
import { cue } from "../../src/languages/cue";
import { growth } from "../growth-helper";
import { PIECES } from "./cue-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "cue", grammar: cue, pieces: PIECES, files: corpus("cue"), cases: 10000 });

// A whole input that is one string (256 characters and more): the string's content, where the
// escapes and interpolations are searched, is then long enough to be indexed (lookups, memos).
const BODY = [
  "\\(a)",
  "\\#(a)",
  "\\##(a)",
  "\\(",
  "\\#(",
  "(",
  ")",
  "\\n",
  "\\#n",
  "\\#",
  "\\u00e9",
  "\\#U0001F604",
  "\\377",
  '\\("x")',
  "\\(1 + f(x))",
  "a ",
  "\n",
  '"',
  "'",
  "#",
  "//",
];

describe("CUE: tokens are Obsidian's on a whole input that is one string", () => {
  it("multi-line and raw strings of 256 characters and more", () => {
    const random = rng(0x637565);
    for (let n = 0; n < 2000; n++) {
      const hashes = "#".repeat(Math.floor(random() * 3));
      const quote = random() < 0.5 ? '"""' : "'''";
      let body = "\n";
      while (body.length < 256 + random() * 200) body += BODY[Math.floor(random() * BODY.length)];
      const text = hashes + quote + body + "\n" + quote + hashes;
      const r = compareLanguage(text, cue, "cue");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (times in
// docs/languages/cue.md, "Growth").
describe("CUE: tokenizing time grows linearly", () => {
  growth("cue", {
    // each string swallows the line comment that starts inside it (rematch cascade)
    "strings holding //": '"//"; ',
    "single-quoted strings holding //": "'//'; ",
    "raw strings holding //": '#"//"#; ',
    "multi-line strings holding //": '"""//"""; ',
    "interpolations holding //": '"\\(//)"; ',
    "strings in interpolations holding //": '"\\("//")"',
    // an unclosed string holding // (to the end of the text): each comment is swallowed by the
    // string that starts before it, and every string scans its body to the end of the text
    // (ours: the body scan is memoized, so each scan stops where an earlier one ended)
    "unclosed raw strings holding //": '#"//',
    "unclosed raw multi-line strings holding //": '#"""//',
    "strings followed by a quote holding //": '"a"\'//',
  });
});
