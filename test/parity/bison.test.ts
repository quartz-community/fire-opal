import { describe, expect, it } from "vitest";
import { bisonGrammar } from "../../src/languages/bison";
import { tokenizerFor } from "../../src/languages/index";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./bison-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "bison",
  grammar: bisonGrammar,
  pieces: PIECES,
  files: corpus("bison"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than 64
// steps) only exist on long texts. Most start with `%%` so that the bison token holds them.
const LONG_PIECES = [
  ...PIECES,
  "%%",
  "%%",
  "a".repeat(80),
  "b ".repeat(40),
  "{" + "a".repeat(80),
  "{" + "{a}".repeat(30),
  "{" + "{ ".repeat(40),
  "%{" + "x".repeat(80),
  "%{" + "{".repeat(80),
  "$<" + "t".repeat(80),
  "$<" + "$<".repeat(40),
  "a".repeat(40) + ":" + "b".repeat(40),
  ":".repeat(80),
  '"' + "a".repeat(70),
  "/*" + "c".repeat(80),
  "%" + "w".repeat(80),
];

describe("Bison: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xb150);
    for (let n = 0; n < 2000; n++) {
      let text = random() < 0.7 ? "%%" : "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, bisonGrammar, "bison");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

// `#a #b …` on one line nests one macro (its expression is Bison again) per `#`, as in C.
describe("Bison: deeply nested macros", () => {
  for (const unit of ["#a ", "\t#include<a.h>"]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens, no stack overflow`, () => {
      const r = compareLanguage(unit.repeat(500), bisonGrammar, "bison");
      expect(r.ours).toBe(r.theirs);
      expect(() => tokenizerFor("bison")!(unit.repeat(5000))).not.toThrow();
    });
  }
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/bison.md, "Growth"). Bison's own patterns only run inside the bison token, from
// the start of the text to its second `%%`, so these are `%%` + the unit repeated + `%%`, which
// `growth()` (the unit alone) can't build: the same measurement, with the separators.
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

function bisonGrowth(cases: Record<string, string>) {
  const run = tokenizerFor("bison")!;
  const text = (unit: string, n: number) => "%%" + unit.repeat(Math.ceil(n / unit.length)) + "%%";
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        let size = 16_000;
        run(text(unit, size));
        while (cpu(() => run(text(unit, size))) < 20 && size < 1_000_000) size *= 4;
        const measure = (n: number) => {
          const s = text(unit, n);
          const l = text(unit, n * 4);
          let a = Infinity;
          let b = Infinity;
          for (let i = 0; i < 5; i++) {
            a = Math.min(
              a,
              cpu(() => run(s)),
            );
            b = Math.min(
              b,
              cpu(() => run(l)),
            );
          }
          return [a, b] as const;
        };
        let [a, b] = measure(size);
        if (b / Math.max(a, 0.5) >= 10) [a, b] = measure(size * 4);
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
  }
}

describe("Bison: tokenizing time grows linearly", () => {
  bisonGrowth({
    // each `{` or `%{` without its close looks for it to the end (memoized / by lookup here)
    "brace blocks never closed": "{",
    "nested braces never closed": "{{",
    "prologues never closed": "%{",
    "prologues and braces never closed": "%{{",
    "blocks with one closed group": "{{a}",
    // each `$<` looks for its `>` to the end of the run (memoized here)
    "type tags never closed": "$<",
    "type tags between variables": "$<$",
    // one run of non-space characters without a `:` (Prism's `\S+(?=:)` runs to its end from
    // every position; one pass here)
    "locations in one long word": "@1",
    "hex prefixes in one long word": "0x",
    // a string swallows the comment that starts inside it, the rematch tries every `{` after
    // it again (skipped here by a memo of the next `{` that can start a block)
    "strings holding a brace and a comment opener": '"{/*"',
    "strings holding a prologue and a comment opener": '"%{/*"',
  });
});

// Prism's own rematch cascades (docs/languages/bison.md, "Growth"): the engine runs Prism's
// algorithm step for step, so these stay quadratic (Prism is as bad or worse): the tokens must be
// Prism's.
const CASCADES = ['"it\'s"', "a'\"", '"{a}/*"'];

describe("Bison: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    for (const [pre, post] of [
      ["", ""],
      ["%%", "%%"],
    ]) {
      it(`${JSON.stringify(pre + unit + post)}: Prism's tokens`, () => {
        for (const n of [1, 2, 5, 300]) {
          const r = compareLanguage(pre + unit.repeat(n) + post, bisonGrammar, "bison");
          expect(r.ours).toBe(r.theirs);
        }
      });
    }
  }
});
