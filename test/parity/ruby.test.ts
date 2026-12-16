import { describe, expect, it } from "vitest";
import { ruby } from "../../src/languages/ruby";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./ruby-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ruby",
  grammar: ruby,
  pieces: PIECES,
  files: corpus("ruby"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "\n".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  '"' + "#{a}".repeat(20) + '"',
  "'" + "#x".repeat(40),
  "`" + "c".repeat(70),
  "%(" + "a".repeat(70),
  "%(" + "(a)".repeat(30) + ")",
  "%[" + "[b] ".repeat(20),
  "%{" + "x\\}".repeat(30),
  "%<" + "y".repeat(70) + ">",
  "%|" + "z".repeat(70),
  "%q!" + "\\!".repeat(40) + "!",
  "%\\" + "a".repeat(70),
  "%r{" + "a".repeat(70) + "}",
  "%x(" + "l".repeat(70),
  "<<EOS\n" + "line\n".repeat(20) + "EOS\n",
  "<<EOS\n" + "line\n".repeat(20),
  "<<~'A'\n" + " a\n".repeat(20) + "A",
  "=begin\n" + "c\n".repeat(40) + "=end\n",
  "=begin\n" + "c =end\n".repeat(20),
  "#" + "c".repeat(80) + "\n",
  "/" + "r".repeat(70) + "/",
  "/[" + "r".repeat(70),
  "/" + "\\/".repeat(40),
  ':"' + "s".repeat(70) + '"',
  "{" + " ".repeat(70) + "k:",
  "@" + "v".repeat(70),
  "A".repeat(70),
  "1".repeat(70),
];

describe("Ruby: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x72);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, ruby, "ruby");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 180_000);
});

// Memoized searches (`firstMatch` and the scans in `textindex.ts`) only record after 64 failed
// candidates, and a memo is per text and name: a name shared between two searches whose
// candidates overlap (`<<` for heredocs and quoted heredocs, `%` for `%x`) reads the other's
// result. Each failing unit is a failed candidate of one greedy pattern, repeated 20–140 times
// before a construct that matches.
const MEMO_FAIL = [
  "% ",
  "%x ",
  "%r ",
  "%q ",
  '"\n',
  "'\n",
  "`\n",
  "<< ",
  "<<'\n",
  "<<-\n",
  "/\n",
  "/[\n",
  "//",
  ":\n",
  ": ",
  "::",
  "{\n",
  ",x\n",
  "=begin ",
  "#{",
  "%(",
  "%[",
  "%{",
  "%<",
  "%|",
  "%\\",
  '"#{}',
  ':"\n',
  "a/ b",
  " /",
];
const MEMO_OK = [
  "%x(a)",
  "%(a)",
  "%[b]",
  "%{c}",
  "%<d>",
  "%q|b|",
  "%r{c}i",
  "%\\a\\",
  '"s"',
  "'t'",
  "`u`",
  "<<A\nA\n",
  "<<'B'\nB\n",
  "<<-C\n C\n",
  "<<~D\n D\n",
  "/re/\n",
  "/[ ]/",
  ":sym",
  "{k: 1}",
  "(m: 2)",
  "=begin\nz\n=end\n",
  "# c\n",
  ':"q"',
  "\n",
  " ",
  "x",
  "%I[a]",
];

// openers and closers of the delimited constructs
const MEMO_SCANS = [
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["%(", ")"],
  ["%[", "]"],
  ["%{", "}"],
  ["%<", ">"],
  ["%|", "|"],
  ["%!", "!"],
  ["%q/", "/"],
  ["%r{", "}"],
  ["%x(", ")"],
  ["/", "/"],
  [':"', '"'],
  ["=begin\n", "\n=end\n"],
] as const;

describe("Ruby: memoized searches", () => {
  it("long runs of failed candidates before a match", () => {
    const random = rng(0x6d);
    const pick = (a: readonly string[]) => a[Math.floor(random() * a.length)]!;
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const parts = 1 + Math.floor(random() * 6);
      for (let i = 0; i < parts; i++)
        text +=
          random() < 0.5 ? pick(MEMO_FAIL).repeat(20 + Math.floor(random() * 121)) : pick(MEMO_OK);
      const r = compareLanguage(text, ruby, "ruby");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 180_000);
  // every failing unit, 70 times, before every pair of matching constructs
  it("each failing unit repeated before each construct", () => {
    for (const fail of MEMO_FAIL) {
      for (const a of MEMO_OK) {
        for (const b of MEMO_OK) {
          const text = fail.repeat(70) + a + fail.repeat(70) + b;
          const r = compareLanguage(text, ruby, "ruby");
          if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
        }
      }
    }
    for (const text of [
      "<< ".repeat(70) + "<<A\nA\n" + "<< ".repeat(70) + "<<'B'\nB\n",
      "%x ".repeat(100) + "%x(a)",
    ]) {
      const r = compareLanguage(text, ruby, "ruby");
      expect(r.ours).toBe(r.theirs);
    }
  }, 180_000);
  // Scans memoized per delimiter (quotes, percent brackets and delimiters): an unclosed one runs
  // over a long stretch and records its positions, then another kind's scan crosses them (the
  // text needs 256 characters or more for memos)
  it("an unclosed scan, then another kind's scan over the same stretch", () => {
    const body = "a".repeat(140);
    for (const [open] of MEMO_SCANS) {
      for (const [open2, close2] of MEMO_SCANS) {
        if (open === open2) continue;
        const text = open + body + open2 + body + close2 + "\n" + open2 + body + close2;
        const r = compareLanguage(text, ruby, "ruby");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }
  });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/ruby.md, "Growth").
describe("Ruby: tokenizing time grows linearly", () => {
  growth("ruby", {
    // each heredoc opener scans every later line for its name (closing lines are looked up)
    "unclosed heredocs": "<<A\n",
    "unclosed quoted heredocs": "<<'A'\n",
    "unclosed heredocs and quotes": '<<A\n"',
    // each `#{` in a quote takes everything up to the next `}`
    "quotes opening interpolations": '"#{',
    // each regex class scans to the end of its line for a `]`
    "unclosed regex classes": "/[",
    // each `=begin` looks for an `=end` at a line start
    "unclosed =begin comments": "=begin\n",
  });
});

// Prism's own rematch cascades (docs/languages/ruby.md, "Growth"): a greedy match swallows a
// token of an earlier greedy pattern that ends inside the next unit, the rematch finds a token
// from the swallowed one's rest that reaches into the unit after, and so on to the end of the
// text. The engine runs Prism's algorithm step for step, so these stay superlinear (as in Prism):
// the tokens must be Prism's. No timing test (load varies).
const CASCADES = ['`"', "`'", '%|"', "%|`", ':"`', '%I:"a\nb"', ':"/'];

describe("Ruby: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), ruby, "ruby");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
