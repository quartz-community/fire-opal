import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { zig } from "../../src/languages/zig";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./zig-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "zig", grammar: zig, pieces: PIECES, files: corpus("zig"), cases: 10000 });

// Long type chains, strings and comments: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps: `.` chains, type units, string bodies) only exist on long
// texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "a.".repeat(70),
  "a.".repeat(70) + "b",
  "a?".repeat(70),
  "?".repeat(80),
  "*".repeat(80),
  "!a".repeat(70),
  "[]const ".repeat(20),
  "[a]".repeat(40),
  "*align(1)".repeat(20),
  "promise->".repeat(20),
  "error.a".repeat(20),
  '"' + "s".repeat(80),
  '"' + "s ".repeat(40) + '"',
  '"' + '\\"'.repeat(40),
  "'" + "c".repeat(70),
  "//" + "c".repeat(80) + "\n",
  "\n  \\\\" + "m".repeat(80),
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Zig: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x219);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, zig, "zig");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Memoized `.` chains in a fragment that doesn't start the text (texts of 256 characters and
// more): the memos hold whole-text positions, the fragment's offset added. `class-name`'s block
// lookahead fails on the chain and memoizes where it ends; the return type after `)` reads that
// memo. With the offset left out, an end read back is off by it: an even offset lands on a `.`
// (the return type is lost), a long one before the scan's own start (no progress).
const FRAGMENT_MEMOS: string[] = [];
for (const before of ["//\n", "//  \n", "//    \n", '""', '"s" ', "'c'"])
  for (const type of [") " + "a.".repeat(40) + "b;{", ")" + "a.".repeat(40) + "b ;\n{"])
    FRAGMENT_MEMOS.push(before + type + " ".repeat(200));
FRAGMENT_MEMOS.push(
  "on{pub fn main() !void {\n    const x: i32 = 42;\n}\n" +
    "?".repeat(14) +
    "a.".repeat(39) +
    "b\n: a align(1?T {: promise =defer allocator.free(bnst " +
    "[]const ".repeat(7) +
    "[]co",
);

describe("Zig: memoized chains in later fragments", () => {
  for (const [i, text] of FRAGMENT_MEMOS.entries()) {
    it(`${JSON.stringify(text.slice(0, 8))}… (${i})`, () => {
      const r = compareLanguage(text, zig, "zig");
      expect(r.ours).toBe(r.theirs);
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/zig.md, "Growth"): `class-name`'s TYPE regex is tried at every start, and each
// start runs through the whole chain of type units after it. Here the result from each unit is
// memoized.
describe("Zig: tokenizing time grows linearly", () => {
  growth("zig", {
    "optional types, chained": "a?",
    "question marks": "?",
    "pointer stars": "*",
    "double pointer stars": "**",
    "dotted names, unfinished": "a.",
    "error unions": "!a",
    "slices of const": "[]const ",
    arrays: "[a][b]",
    "aligned pointers": "*align(1)",
    "promise arrows": "promise->",
    "mixed prefixes": "**a?**a?*[]",
  });
});

// The same, with one `{` at the end of the text: every type between the brackets is a match that
// cuts the fragment, and the rest is walked again up to the `{` (Prism: quadratic). The walks are
// memoized on the whole text, by where the fragment ends. As `growth` (CPU time, best of five),
// with the `{` after the repeated unit.
describe("Zig: tokenizing time grows linearly with a brace at the end", () => {
  const run = tokenizerFor("zig")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  const cases: Record<string, [string, string]> = {
    "types in brackets, then a `{`": ["[:x,]a?", ";{"],
    "types in brackets": ["[:x,]", "{"],
    "optional types with types in brackets": ["?[:x)]", ";{"],
  };
  for (const [name, [unit, end]] of Object.entries(cases)) {
    it(
      name,
      () => {
        const text = (n: number) => unit.repeat(Math.ceil(n / unit.length)) + end;
        let size = 16_000;
        let small = text(size);
        run(small);
        while (cpu(() => run(small)) < 20 && size < 1_000_000) {
          size *= 4;
          small = text(size);
        }
        const large = text(size * 4);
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
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
        // and Prism's tokens
        const r = compareLanguage(text(2000), zig, "zig");
        expect(r.ours).toBe(r.theirs);
      },
      180_000,
    );
  }
});

// Prism's own rematch cascades (docs/languages/zig.md, "Growth"): a greedy char swallows the
// string that starts inside it, and the rematch finds a string or char reaching into the next
// unit, and so on to the end of the text. The engine runs Prism's algorithm step for step, so
// these stay quadratic (as in Prism): the tokens must be Prism's. No timing test (load varies).
const CASCADES = ["'\"'", "''\"", "'''\"", "'\"''", "'\"'x", "c'\"'"];

describe("Zig: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), zig, "zig");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
