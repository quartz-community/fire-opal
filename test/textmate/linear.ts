// Linear time of a grammar on long and repetitive input: one test per case, `unit` repeated to 20k
// and 80k characters, 4x the text in under 12x the time (linear is ~4x, quadratic ~16x). Times are
// this process's CPU time, the small and large runs interleaved, best of five; over the limit, the
// case is measured once more at 4x the size (load on the machine, the whole suite running in
// parallel, can push one measurement over; a quadratic input is ~16x again), unless the large run
// already took over a second (no timer noise, and a quadratic input would take minutes).
import { expect, it } from "vitest";

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

export function linear(run: (code: string) => unknown, cases: Record<string, string>) {
  for (const [name, unit] of Object.entries(cases))
    it(
      name,
      () => {
        const measure = (n: number) => {
          const small = unit.repeat(Math.ceil(n / unit.length));
          const large = unit.repeat(Math.ceil((4 * n) / unit.length));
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
          return [a, b] as const;
        };
        let [a, b] = measure(20_000);
        if (b / Math.max(a, 0.5) >= 12 && b < 1000) [a, b] = measure(80_000);
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(12);
      },
      120_000,
    );
}
