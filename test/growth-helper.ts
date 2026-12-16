// Linear growth on inputs where Prism's tokenizing grows quadratically: 4x the text in under 10x
// the time (linear is ~4x, quadratic ~16x; between, the noise of test files running in
// parallel). Languages call it from their own test file with their cases.
import { expect, it } from "vitest";
import { tokenizerFor } from "../src/languages";

const time = (f: () => unknown) => {
  let best = Infinity;
  for (let i = 0; i < 5; i++) {
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};

/** One test per case: `unit` repeated to n and 4n characters (n from 16k, so the smaller takes 20 ms). */
export function growth(language: string, cases: Record<string, string>) {
  const run = tokenizerFor(language)!;
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        // from 16k characters up, until the small text takes 20 ms: at a few milliseconds the
        // noise of a busy machine decides the ratio
        let size = 16_000;
        let small = unit.repeat(Math.ceil(size / unit.length));
        run(small); // warm up
        let a = time(() => run(small));
        while (a < 20 && size < 1_000_000) {
          size *= 4;
          small = unit.repeat(Math.ceil(size / unit.length));
          a = time(() => run(small));
        }
        const large = unit.repeat(Math.ceil((size * 4) / unit.length));
        const b = time(() => run(large));
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      120_000,
    );
  }
}
