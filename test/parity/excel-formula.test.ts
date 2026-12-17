import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { excelFormula } from "../../src/languages/excel-formula";
import { growth } from "../growth-helper";
import { PIECES } from "./excel-formula-pieces";
import { corpus } from "./corpus";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "excel-formula",
  grammar: excelFormula,
  pieces: PIECES,
  files: corpus("excel-formula"),
  cases: 10000,
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/excel-formula.md, "Growth"): the reference regex tries every start in a long run
// of path characters and scans the run to its end from each; ours memoizes the run.
describe("excel-formula: tokenizing time grows linearly", () => {
  growth("excel-formula", {
    "dots without a !": ".",
    "exclamation marks": "!",
    "sheet names": "a!",
    "unfinished ranges": "A1:",
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// As `growth`, for a long run of letters between a start and an end (not a repeated unit): the
// whole text is one range token, and inside it `\$?[A-Z]+\$?\d+` (the range's `cell`) is tried at
// every letter of the run, each try scanning to the run's end (quadratic in Prism: 64k
// characters, Prism 8.8 s). Ours goes on after the run once a start in it fails.
describe("excel-formula: tokenizing time grows linearly on a long range column", () => {
  const run = tokenizerFor("excel-formula")!;
  const cases: Record<string, [start: string, end: string]> = {
    "A…A:B": ["", ":B"],
    "$A…A:$B": ["$", ":$B"],
    "=SUM(A…A:B)": ["=SUM(", ":B)"],
  };
  for (const [name, [start, end]] of Object.entries(cases)) {
    it(
      name,
      () => {
        const text = (size: number) => start + "A".repeat(size) + end;
        expect(run(text(300)).length).toBeGreaterThan(0);
        let size = 16_000;
        let small = text(size);
        run(small); // warm up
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
      },
      180_000,
    );
  }
  it("Prism's tokens", () => {
    for (const [start, end] of Object.values(cases)) {
      const r = compareLanguage(start + "A".repeat(300) + end, excelFormula, "excel-formula");
      expect(r.ours).toBe(r.theirs);
    }
  });
});

// Prism's own rematch cascade (docs/languages/excel-formula.md, "Growth"): each quoted sheet
// name swallows the string that ends inside it, the rematch finds a string reaching into the
// next unit, and so on. The engine runs Prism's algorithm step for step, so these stay quadratic
// (Prism is worse): the tokens must be Prism's. No timing test (load varies).
const CASCADES = [
  "\"'!",
  "'!\"",
  "!\"'",
  "'\"'!",
  "'!N(\"",
  "\"'!x",
  "a'!\"",
  // found by a reviewer, same family
  "\"'!'",
  '\'!"""',
  "N(\"'!",
  "\"'!N(",
  "'!\"'!\"",
  "x'!\"",
  "[\"'!",
  "\"[a]'!",
];

describe("excel-formula: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), excelFormula, "excel-formula");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
