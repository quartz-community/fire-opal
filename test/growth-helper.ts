// Linear growth on inputs where Prism's tokenizing grows quadratically: 4x the text in under 10x
// the time (linear is ~4x, quadratic ~16x). Languages call it from their own test file with their
// cases. Times are this process's CPU time, the small and large runs interleaved, best of five:
// other processes (test files running in parallel, other jobs) then hardly affect the ratio.
import { expect, it } from "vitest";
import { tokenizerFor } from "../src/languages";

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/** One test per case: `unit` repeated to n and 4n characters (n from 16k, so the smaller takes 20 ms). */
export function growth(language: string, cases: Record<string, string>) {
  const run = tokenizerFor(language)!;
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        // from 16k characters up, until the small text takes 20 ms: at a few milliseconds the
        // timer's resolution and the garbage collector decide the ratio
        let size = 16_000;
        let small = unit.repeat(Math.ceil(size / unit.length));
        run(small); // warm up
        while (cpu(() => run(small)) < 20 && size < 1_000_000) {
          size *= 4;
          small = unit.repeat(Math.ceil(size / unit.length));
        }
        const large = unit.repeat(Math.ceil((size * 4) / unit.length));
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
}
