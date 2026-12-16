import { describe, expect, it } from "vitest";
import { d } from "../../src/languages/d";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./d-pieces";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "d", grammar: d, pieces: PIECES, files: corpus("d"), cases: 10000 });

// Long string, comment and token-string bodies, and delimited strings over many lines: the text
// index (texts of 256 characters or more) and memoized scans (more than 64 steps) only exist on
// long texts. Each kind of scan has its own memo (one per quote, one per delimiter).
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "\n".repeat(70),
  "x\n".repeat(40),
  'q"A\n',
  'q"A\n"',
  'q"B\n',
  'q"AB\n',
  'q"A_\n',
  '\nA"',
  '\nB"',
  '\nAB"',
  '\nA_"',
  '\u2028B"',
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  "`" + "r".repeat(70),
  "`" + "r\n".repeat(40) + "`",
  'r"' + "\\`".repeat(40),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "/+" + "c".repeat(80),
  "/+" + "/+c+/".repeat(20),
  "+/".repeat(10),
  "q{" + "c".repeat(80),
  "q{" + "{c}".repeat(30),
  "}".repeat(5),
  'q"[' + "c".repeat(70),
  'q"' + "c".repeat(70),
];

describe("D: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xd);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, d, "d");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);

  it("delimited strings with other identifiers over the same lines", () => {
    // `q"A` fails after more than 64 lines (its scan is remembered), its `"` opens a plain string
    // that ends before `q"B`, whose scan crosses the same lines to its `B"` (a `B"` before it,
    // not at a line start, is where the `q"(.)…\2"` alternative would end instead)
    for (const lines of [10, 70, 300]) {
      for (const text of [
        'q"A\n"q"B\n' + "\n".repeat(lines) + 'xB"\nB"',
        'q"A\n"q"B\n' + "y\n".repeat(lines) + 'xB"\nB"',
        'q"A\n"q"B\n' + "\r\n".repeat(lines) + 'xA"B"\nB"',
      ]) {
        const r = compareLanguage(text, d, "d");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }
  });
});

// Inputs where Prism's tokenizing grows quadratically (or ours did) and ours must stay linear
// (Prism's times in docs/languages/d.md, "Growth").
describe("D: tokenizing time grows linearly", () => {
  growth("d", {
    // `$` and keywords: one pass that stops at either (a search for one past the other scanned
    // to the end of the text once per match)
    "dollars after a word": "a$",
    dollars: "$",
    "keywords without a dollar": "foreach_$ int ",
    // unclosed comments and strings: lookups and memoized bodies
    "strings holding a nested comment opener": '"/+',
    "nested comment openers before a quote": '/+"',
    "backtick strings holding a nested comment opener": "`/+",
    "strings holding a block comment": '"/*"',
    "token strings holding a nested comment opener": "q{/+}",
    "nested comment openers, unclosed": "/+ /+",
    "delimited strings, unclosed": 'q"EOS\n',
    "bracket strings, unclosed": 'q"[',
    "q strings with a slash delimiter, unclosed": 'q"/',
    "delimited strings before a nested comment opener": 'q"EOS\nEOS"/+',
    "backtick strings holding a line comment": "`//`",
    "quotes and apostrophes": "\"'",
  });
});

// `q"IDENT` strings, each with its own identifier and unclosed: Prism scans the rest of the text
// once per identifier (quadratic); ours looks each one up in a table of closing lines.
describe("D: distinct delimited strings grow linearly", () => {
  const run = tokenizerFor("d")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const t = process.cpuUsage(s);
    return (t.user + t.system) / 1000;
  };
  const name = (i: number) => {
    let w = "";
    do {
      w += String.fromCharCode(0x61 + (i % 26));
      i = Math.floor(i / 26);
    } while (i > 0);
    return w;
  };
  const cases: Record<string, (i: number) => string> = {
    "numbered identifiers": (i) => `q"I${i}\n`,
    "numbered identifiers between lines": (i) => `q"I${i}\nx\n`,
    "letter identifiers": (i) => `q"${name(i)}\n`,
    "letter identifiers, CR LF, closed later": (i) => `q"${name(i)}\r\n${name(i + 7)}"\r\n`,
  };
  const make = (unit: (i: number) => string, size: number) => {
    let s = "";
    for (let i = 0; s.length < size; i++) s += unit(i);
    return s;
  };
  for (const [label, unit] of Object.entries(cases)) {
    it(
      label,
      () => {
        for (const n of [100, 1000, 5000]) {
          const r = compareLanguage(make(unit, n), d, "d");
          if (!r.same) expect(r.ours).toBe(r.theirs);
        }
        const small = make(unit, 16_000);
        const large = make(unit, 64_000);
        run(small);
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 5; i++) {
          a = Math.min(
            a,
            cpu(() => run(small)),
          );
          b = Math.min(
            b,
            cpu(() => run(large)),
          );
        }
        expect(b / Math.max(a, 2), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
  }
});

// Prism's own rematch cascades (docs/languages/d.md, "Growth"): a greedy match (a token string,
// a string, a q-string, a comment) swallows a token that ends inside the next unit, the rematch finds a token
// from the swallowed one's rest that reaches into the unit after, and so on to the end of the
// text. The engine runs Prism's algorithm step for step, so these stay quadratic (Prism is as
// quadratic, or worse): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  'q{"}',
  'q{x"}',
  'q{q{"}}',
  'q{"}\n',
  "q{`}",
  'q{"}q{',
  '+/+E"',
  "+/+E`",
  'q{"/+}+/',
  'q{"/*}*/',
  "q{`/+}+/",
  'q{/"}',
  'r"}q{',
  "q{'\"}",
  "q{\"'}",
  'q{`"}',
  'q{"`}',
  "q{x`}",
  'q{r"}',
  'x"*/*/',
  '*/q"q"/',
  'q"/*/]"',
  '/*/+q"EOS\n',
];

describe("D: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 3, 5, 17, 300]) {
        const r = compareLanguage(unit.repeat(n), d, "d");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
