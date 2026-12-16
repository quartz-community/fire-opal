import { describe, expect, it } from "vitest";
import {
  BRACKETS,
  FILE_TESTS,
  KEYWORDS,
  QUOTE_LIKE,
  SLASH_REGEX_FOLLOWERS,
  WORD_OPERATORS,
  perl,
} from "../../src/languages/perl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { oracle } from "./oracle";
import { PIECES } from "./perl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "perl", grammar: perl, pieces: PIECES, files: corpus("perl"), cases: 10000 });

// The matchers are built from data (operator names, bracket pairs, modifier letters, word
// lists): each regex rebuilt from that data, as prism-perl.js builds it, is Obsidian's.
describe("perl: the grammar's data is Obsidian's", () => {
  const g = oracle().languages.perl as Record<string, unknown>;
  const source = (type: string, j: number): string => {
    const v = g[type];
    const p = (Array.isArray(v) ? v[j] : v) as RegExp | { pattern: RegExp };
    return (p instanceof RegExp ? p : p.pattern).source;
  };
  // as prism-perl.js escapes them: outside a class `(){}[]` (not `<>`), inside one only `[`'s `]`
  const out = (c: string) => ("(){}[]".includes(c) ? "\\" + c : c);
  const inClass = (c: string) => (c === "[" ? "[" : c === "]" ? "\\]" : c);
  const bracket = (b: string) =>
    `${out(b[0]!)}(?:[^${inClass(b[0]!)}${inClass(b[1]!)}\\\\]|\\\\[\\s\\S])*${out(b[1]!)}`;
  const brackets = `(?:${BRACKETS.map(bracket).join("|")})`;
  // the free delimiter excludes the openers, written `{(\[<`
  const opener = `[^a-zA-Z0-9\\s${["{", "(", "[", "<"]
    .filter((o) => BRACKETS.some((b) => b[0] === o))
    .map((o) => (o === "[" ? "\\[" : o))
    .join("")}]`;
  const body = (n: number) => `(?:(?!\\${n})[^\\\\]|\\\\[\\s\\S])*\\${n}`;
  const names = (list: readonly string[]) => `\\b(?:${list.join("|")})(?![a-zA-Z0-9])\\s*`;

  it("string[0]: q qq qw qx", () => {
    const op = QUOTE_LIKE.string;
    expect(source("string", 0)).toBe(
      `${names(op.names)}(?:(${opener})${body(1)}|([a-zA-Z0-9])${body(2)}|${brackets})`,
    );
  });
  it("regex[0]: m qr", () => {
    const op = QUOTE_LIKE.match;
    expect(source("regex", 0)).toBe(
      `${names(op.names)}(?:(${opener})${body(1)}|([a-zA-Z0-9])${body(2)}|${brackets})[${op.flags}]*`,
    );
  });
  it("regex[1]: s tr y", () => {
    const op = QUOTE_LIKE.substitution;
    const two = (n: number) => `${body(n)}${body(n)}`;
    expect(source("regex", 1)).toBe(
      `(^|[^-])${names(op.names)}(?:(${opener})${two(2)}|([a-zA-Z0-9])${two(3)}|${brackets}\\s*${brackets})[${op.flags}]*`,
    );
  });
  it("regex[2]: what may follow /…/", () => {
    expect(source("regex", 2)).toBe(
      `\\/(?:[^\\/\\\\\\r\\n]|\\\\.)*\\/[${QUOTE_LIKE.match.flags}]*(?=\\s*(?:$|[\\r\\n,.;})&|\\-+*~<>!?^]|(?:${SLASH_REGEX_FOLLOWERS.join("|")})\\b))`,
    );
  });
  it("keyword, operator", () => {
    expect(source("keyword", 0)).toBe(`\\b(?:${KEYWORDS.join("|")})\\b`);
    const op = source("operator", 0);
    expect(op.startsWith(`-[${FILE_TESTS}]\\b|`)).toBe(true);
    expect(op.endsWith(`|\\b(?:${WORD_OPERATORS.join("|")})\\b`)).toBe(true);
  });
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "\n".repeat(70),
  " ".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  "`" + "c".repeat(70),
  "'" + "s".repeat(70),
  "'" + "s".repeat(70) + "'",
  "'" + "\\'".repeat(40),
  "q(" + "a".repeat(70),
  "q(" + "a".repeat(70) + ")",
  "qq{" + "x\\}".repeat(30),
  "qw[" + "w ".repeat(40) + "]",
  "q<" + "y".repeat(70) + ">",
  "q!" + "z".repeat(70),
  "q!" + "\\!".repeat(40) + "!",
  "q\\" + "a".repeat(70),
  "s\\" + "a".repeat(70) + "\\",
  "m{" + "a".repeat(70) + "}",
  "s{" + "a".repeat(70) + "}",
  "s{" + "a".repeat(70) + "} {b}",
  "s/" + "a".repeat(70) + "/",
  "tr/" + "a".repeat(70) + "/" + "b".repeat(70) + "/",
  "y a" + "b".repeat(70),
  "/" + "r".repeat(70),
  "/" + "r".repeat(70) + "/",
  "/" + "\\/".repeat(40),
  "#" + "c".repeat(80) + "\n",
  "\n=pod\n" + "p\n".repeat(40) + "=cut\n",
  "\n=pod\n" + "p =".repeat(30),
  "\n" + " ".repeat(70) + "=x",
  "$" + "v".repeat(70),
  "<" + "f".repeat(70),
  "1".repeat(70),
  "1.2".repeat(30),
  "x" + "=".repeat(70),
];

describe("perl: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x70);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, perl, "perl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 180_000);
});

// Memoized searches record after 64 failed candidates, per text and name: each failing unit is a
// failed candidate of one greedy pattern, repeated 20–140 times before a construct that matches.
const MEMO_FAIL = [
  "a#",
  "$#",
  "\\#",
  "= ",
  "\n= ",
  "x=a",
  '"\n',
  "'\n",
  "`\n",
  "q ",
  "q(",
  "q{",
  "m ",
  "s ",
  "-s/",
  "as/",
  "tr ",
  "y{",
  "s{a}",
  "s{a}x",
  "/\n",
  "/a/b ",
  "a/b",
  "qw",
  "m\\",
  "s\\a",
];
const MEMO_OK = [
  "# c\n",
  "\n=pod\n=cut\n",
  '"s"',
  "'t'",
  "`u`",
  "q(a)",
  "qq{b}",
  "qw[c]",
  "q<d>",
  "q!e!",
  "m/f/i",
  "qr{g}",
  "s/a/b/g",
  "tr{a}{b}",
  "y(a)[b]",
  "s xaxbx",
  "/re/;",
  "/re/\n",
  "q\\a\\",
  "s\\a\\b\\",
  "\n",
  " ",
  "x",
];

// openers and closers of the delimited constructs
const MEMO_SCANS = [
  ['"', '"'],
  ["'", "'"],
  ["`", "`"],
  ["q(", ")"],
  ["q[", "]"],
  ["q{", "}"],
  ["q<", ">"],
  ["q|", "|"],
  ["q!", "!"],
  ["m/", "/"],
  ["qr{", "}"],
  ["s{a}{", "}"],
  ["s/a/", "/"],
  ["/", "/"],
  ["\n=pod\n", "=cut\n"],
] as const;

describe("perl: memoized searches", () => {
  it("long runs of failed candidates before a match", () => {
    const random = rng(0x6d);
    const pick = (a: readonly string[]) => a[Math.floor(random() * a.length)]!;
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const parts = 1 + Math.floor(random() * 6);
      for (let i = 0; i < parts; i++)
        text +=
          random() < 0.5 ? pick(MEMO_FAIL).repeat(20 + Math.floor(random() * 121)) : pick(MEMO_OK);
      const r = compareLanguage(text, perl, "perl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 180_000);
  it("each failing unit repeated before each construct", () => {
    for (const fail of MEMO_FAIL) {
      for (const a of MEMO_OK) {
        for (const b of MEMO_OK) {
          const text = fail.repeat(70) + a + fail.repeat(70) + b;
          const r = compareLanguage(text, perl, "perl");
          if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
        }
      }
    }
  }, 180_000);
  // an unclosed scan runs over a long stretch and records its positions, then another kind's
  // scan crosses them
  it("an unclosed scan, then another kind's scan over the same stretch", () => {
    const body = "a".repeat(140);
    for (const [open] of MEMO_SCANS) {
      for (const [open2, close2] of MEMO_SCANS) {
        if (open === open2) continue;
        const text = open + body + open2 + body + close2 + "\n" + open2 + body + close2;
        const r = compareLanguage(text, perl, "perl");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }
  });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/perl.md, "Growth").
describe("perl: tokenizing time grows linearly", () => {
  growth("perl", {
    // each `=\w` at a line start scans to the end for a `=cut`
    "POD starts without =cut": "\n=x",
    "POD starts after whitespace without =cut": " \n =a",
    // each `<` takes non-space characters to the end looking for a `>`
    "filehandle starts without >": "<a",
    "filehandle starts and lone underscores": "<_",
    "filehandle starts, << between": "<a<",
  });
});

// Prism's own rematch cascades (docs/languages/perl.md, "Growth"): a greedy match swallows a
// token of another greedy pattern that ends inside the next unit, the rematch finds a token from
// the swallowed one's rest that reaches into the unit after, and so on to the end of the text.
// The engine runs Prism's algorithm step for step, so these stay quadratic (Prism's are worse):
// the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  "\"'",
  "'\"",
  "`'",
  "'`",
  'q!"',
  '"q!',
  '/"/;',
  "/'/;",
  'q a"',
  "m a'",
  "qr'\"",
  "\"#'",
  "/'#/;",
  "s{\"}{'}",
  "'\"q{",
  "'/\"/;",
  "'\"/a/;",
  "qx/a/b/a/s\n=\n",
  "'\\s|a|tr xaxbx",
];

describe("perl: Prism's rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 3, 7, 300]) {
        const r = compareLanguage(unit.repeat(n), perl, "perl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
