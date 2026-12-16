// Inputs where Prism's tokenizing grows quadratically: ours has to stay linear (4x the text
// in well under 8x the time; quadratic is ~16x). scripts/growth.ts searches for new ones.
import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../src/languages";

const CASES: Record<string, string> = {
  // each string swallows a comment to the end of the line, and each swallow re-runs the
  // comment patterns over the rest (Prism's rematch)
  "strings with //": '"//"; ',
  "strings then an unclosed /*": '"/*',
  // each regex attempt scans to the end of the line
  "unclosed regex classes": "(/[",
  "escaped slashes": "]\\/**",
  // what may follow a regex: spaces and comments, scanned again from each attempt
  "block comments after regex-like text": ">*//*",
};

const time = (f: () => unknown) => {
  let best = Infinity;
  for (let i = 0; i < 3; i++) {
    const s = performance.now();
    f();
    best = Math.min(best, performance.now() - s);
  }
  return best;
};

describe("tokenizing time grows linearly on Prism's quadratic inputs", () => {
  const run = tokenizerFor("javascript")!;
  for (const [name, unit] of Object.entries(CASES)) {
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
});
