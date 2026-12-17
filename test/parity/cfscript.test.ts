import { describe, expect, it } from "vitest";
import { cfscript } from "../../src/languages/cfscript";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { PIECES } from "./cfscript-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "cfscript",
  grammar: cfscript,
  pieces: PIECES,
  files: corpus("cfscript"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times
// in docs/languages/cfscript.md). The first three were quadratic here too before the fixes.
const QUADRATIC_IN_PRISM: Record<string, string> = {
  // each U+00A0 is a name for `function-variable`, whose `\s*` skips the rest of the run
  "a run of U+00A0": "\u00a0",
  "a run of U+2028": "\u2028",
  // each string swallows the line comment inside it; the block comment then runs again on the
  // rest (a scan from one `/` to the next before it jumped from `/*` to `/*`)
  "strings holding a line comment opener": "'//'",
  "strings holding a block comment opener": "'/*'",
  "a quote, the other quote, a line comment opener": "\"'//",
  // one long word: Prism's `function-variable` tries every position in it
  "numbers with an exponent, as one word": "1e5",
};

describe("cfscript: tokenizing time grows linearly", () => {
  growth("cfscript", QUADRATIC_IN_PRISM);
});

describe("cfscript: Prism's quadratic inputs give Prism's tokens", () => {
  for (const unit of Object.values(QUADRATIC_IN_PRISM)) {
    it(`${JSON.stringify(unit)} repeated`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), cfscript, "cfscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// Inputs that aren't one unit repeated: a run of names (U+00A0) before one `=` or `:` whose
// lookahead scans far. Quadratic here (as in Prism) before the lookahead after `=` / `:` was
// memoized per position.
const SHAPES: Record<string, (n: number) => string> = {
  "U+00A0 run, `=`, spaces, a name": (n) => "\u00a0".repeat(n) + "=" + " ".repeat(n) + "x",
  "U+00A0 run, `=(`, a long parameter list": (n) => "\u00a0".repeat(n) + "=(" + "a".repeat(n) + ")",
  "U+00A0 run, `=b`, spaces": (n) => "\u00a0".repeat(n) + "=b" + " ".repeat(n) + "x",
  "U+00A0 run, `:`, spaces, a name": (n) => "\u00a0".repeat(n) + ":" + " ".repeat(n) + "x",
};

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("cfscript: tokenizing time grows linearly (shaped inputs)", () => {
  const run = tokenizerFor("cfscript")!;
  for (const [name, shape] of Object.entries(SHAPES)) {
    it(
      name,
      () => {
        // best of five, interleaved; over 10x is measured again once at 4x the size
        const measure = (n: number) => {
          const s = shape(n);
          const l = shape(n * 4);
          run(s);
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
        let [a, b] = measure(4_000);
        if (b / Math.max(a, 0.5) >= 10) [a, b] = measure(16_000);
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
    it(`${name}: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(shape(n), cfscript, "cfscript");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
