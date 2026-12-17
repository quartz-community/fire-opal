import { describe, expect, it } from "vitest";
import { livescript } from "../../src/languages/livescript";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./livescript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "livescript",
  grammar: livescript,
  pieces: PIECES,
  files: corpus("livescript"),
  cases: 10000,
});

// Long runs of escapes and classes: a string's or a regex's body scan takes more than 64 steps
// there (where scans are remembered, per position, on the whole text), between openers of every
// kind, so that a scan of one kind reaches positions another kind remembered.
const SOME = [
  '"',
  "'",
  '"""',
  "'''",
  "/",
  "//",
  "#",
  "#{a}",
  "\\",
  "/*",
  "*/",
  "a ",
  "\n",
  "x-Y",
  "[",
  "]",
];
const ESCAPES = ["\\a", "\\'", '\\"', "\\/", "[a]", "a", "\\#"];
const QUOTES = ["'", '"', "/"];

describe("LiveScript: tokens are Obsidian's on long runs of escapes", () => {
  it("strings and regexes of 256 characters and more", () => {
    const random = rng(0x6c7363);
    const pick = (list: string[]) => list[Math.floor(random() * list.length)]!;
    for (let n = 0; n < 2000; n++) {
      const some = (k: number) => {
        let t = "";
        for (let i = 0; i < k; i++) t += pick(SOME);
        return t;
      };
      // mostly escapes, now and then a quote (which closes one kind of string, not the other)
      let run = "";
      const units = 70 + Math.floor(random() * 60);
      for (let i = 0; i < units; i++) run += random() < 0.93 ? pick(ESCAPES) : pick(QUOTES);
      let text = some(Math.floor(random() * 6)) + run + some(Math.floor(random() * 30));
      while (text.length < 256) text += some(1);
      const r = compareLanguage(text, livescript, "livescript");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Prism's rematch cascades (docs/languages/livescript.md, "Growth"): quadratic in both, so not
// timed, but their tokens must be Prism's at every length (a cascade pairs quotes and slashes
// differently at each step, and the direct scans give way to lookups past 32 characters).
const CASCADES = [
  "'/",
  "/'",
  "'//",
  "//'",
  '/*"',
  '"/*',
  "'\"/",
  "''''\"",
  '/a "b/',
  "'a // bfunction",
  "\"a'b/c//",
  "//\n'",
  "/a'",
  "'/a",
  "'''\"/",
  "\"'/",
  "'''\"/*",
  '"""\'"/',
  "'''\"//",
  "'''\"/a",
  '"""\'/',
  "'''/",
  "//'''",
  "'''//",
  "/*'''",
  "/a/",
];

describe("LiveScript: tokens are Obsidian's on rematch cascades", () => {
  it("each unit repeated", () => {
    for (const unit of CASCADES)
      for (const times of [1, 2, 3, 7, 50, 120]) {
        const text = unit.repeat(times);
        const r = compareLanguage(text, livescript, "livescript");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically, or where ours did, and ours must stay
// linear (times in docs/languages/livescript.md, "Growth"). Prism's rematch cascades (a regex
// swallowing a string, which then pairs its quotes differently) stay quadratic in ours too: they
// are listed there, not here.
describe("LiveScript: tokenizing time grows linearly", () => {
  growth("livescript", {
    // a backslash word to the end of the text, searched again after each regex swallowed part of
    // it (ours: the word's end memoized on the whole text)
    "escaped slashes in single-slash regexes": "/\\//",
    "escaped slashes in double-slash regexes": "//\\//",
    "words and escaped slashes": "with/\\//",
    // block comments after a backslash, passed over by every search (ours: the next one that
    // counts, memoized)
    "strings and escaped block comment openers": '"#x"\\/* x */\t',
    // unclosed regex bodies and strings: Prism scans to the end from each opener
    "unclosed classes in single-slash regexes": "/[",
    "unclosed classes in double-slash regexes": "//[",
    "double quotes and slashes": '"/',
    "slashes and double quotes": '/"',
    "double quotes and double slashes": '"//',
    "escaped double quotes": '\\"',
    "escaped single quotes": "\\'",
    "unclosed double-quoted strings with escapes": '"\\',
    "unclosed single-quoted strings with escapes": "'\\",
    "escaped quotes in double-quoted strings": '"\\""',
    "word lists and double slashes": "<[//",
    "double slashes and word lists": "//<[",
    "word lists and backslash words": "<[\\a,",
  });
});
