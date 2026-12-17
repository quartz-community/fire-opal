import { describe, expect, it } from "vitest";
import { apl } from "../../src/languages/apl";
import { tokenizerFor } from "../../src/languages";
import { corpus } from "./corpus";
import { PIECES } from "./apl-pieces";
import { compareLanguage } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({ prism: "apl", grammar: apl, pieces: PIECES, files: corpus("apl"), cases: 10000 });

// Prism's number regex is quadratic on a word character followed by one long run of digits
// (docs/languages/apl.md, "Growth"): `\d*` backtracks across the rest of the run at every start,
// because `\b` never holds inside it. Ours skips the whole run after a failed start. A repeated
// unit can't build such a run (each repetition starts a new one), so these texts are one run
// each, not `growth()` cases.
const LONG_DIGIT_RUNS: Record<string, (n: number) => string> = {
  "a letter, then digits": (n) => "a" + "1".repeat(n),
  "an underscore, then digits": (n) => "_" + "1".repeat(n),
  "a letter, then digits, then a dot": (n) => "a" + "1".repeat(n) + ".",
};

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

describe("apl: tokenizing time grows linearly", () => {
  const run = tokenizerFor("apl")!;
  for (const [name, text] of Object.entries(LONG_DIGIT_RUNS)) {
    it(
      name,
      () => {
        // from 16k characters up, until the small text takes 20 ms (as in growth-helper.ts)
        let size = 16_000;
        run(text(size)); // warm up
        while (cpu(() => run(text(size))) < 20 && size < 4_000_000) size *= 4;
        // best of up to five, interleaved: a ratio under the limit ends it, and so does a large
        // text that alone took seconds (quadratic, not load on the machine)
        const small = text(size);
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
          if (b / Math.max(a, 0.5) < 10 || b > 2000) break;
        }
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
  }
});

describe("apl: long digit runs give Prism's tokens", () => {
  for (const [name, text] of Object.entries(LONG_DIGIT_RUNS)) {
    it(name, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(text(n), apl, "apl");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
