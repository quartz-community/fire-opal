// Linear growth on inputs where Prism's tokenizing grows quadratically: 4x the text in well under
// 8x the time (quadratic is ~16x). Languages call it from their own test file with their cases.
import { expect, it } from "vitest";
import { tokenizerFor } from "../src/languages";

const time = (f: () => unknown) => {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};

/** One test per case: `unit` repeated to ~16k and ~64k characters. */
export function growth(language: string, cases: Record<string, string>) {
  const run = tokenizerFor(language)!;
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        const small = unit.repeat(Math.ceil(16_000 / unit.length));
        const large = unit.repeat(Math.ceil(64_000 / unit.length));
        run(small); // warm up
        const a = time(() => run(small));
        const b = time(() => run(large));
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(8);
      },
      30_000,
    );
  }
}
