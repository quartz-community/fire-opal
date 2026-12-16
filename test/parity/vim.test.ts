import { describe, expect, it } from "vitest";
import { vim } from "../../src/languages/vim";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./vim-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "vim", grammar: vim, pieces: PIECES, files: corpus("vim"), cases: 10000 });

describe("vim: linear where Prism is quadratic", () => {
  growth("vim", {
    // the `"` before each `'\"'` fails only at the end of the line, from every new fragment
    // (memoized on the whole text here)
    "escaped quotes between single-quoted strings": "\\\"'",
    // every `"` is escaped: each scan reaches the end of the line (memoized)
    "escaped double quotes": '\\"',
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// A quote of the other kind that doesn't occur: each string found leaves a new fragment, and
// `indexOf` searches it to the end for that quote. A native scan hides this below ~256k
// characters (and the growth helper stops at a smaller size in a warm process), so these run at
// fixed sizes, 256k and 1M: ~4x by lookup, ~12x to 14x with `indexOf`.
describe("vim: quotes by lookup (256k and 1M characters)", () => {
  const run = tokenizerFor("vim")!;
  const cases: Record<string, string> = {
    "double-quoted strings and no apostrophe": '"a" ',
    "single-quoted strings and no double quote": "'a' ",
  };
  for (const [name, unit] of Object.entries(cases)) {
    it(
      name,
      () => {
        const small = unit.repeat(256_000 / unit.length);
        const large = unit.repeat(1_024_000 / unit.length);
        run(small); // warm up
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 3; i++) {
          a = Math.min(
            a,
            cpu(() => run(small)),
          );
          b = Math.min(
            b,
            cpu(() => run(large)),
          );
        }
        expect(b / a, `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(8);
      },
      180_000,
    );
  }
});
