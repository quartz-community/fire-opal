import { describe, expect, it } from "vitest";
import { enterTokenize, leaveTokenize, nextOccurrence } from "../src/core/textindex";

/** CPU milliseconds of `f`. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/** Inside a tokenize, as the matchers search (the index lives for one tokenize). */
function indexed<T>(_text: string, f: () => T): T {
  enterTokenize();
  try {
    return f();
  } finally {
    leaveTokenize();
  }
}

describe("nextOccurrence", () => {
  it("is indexOf, in any order of searches", () => {
    const text = "ab".repeat(200) + "cab" + "xyz".repeat(100) + "ab";
    const froms = [0, 5, 3, 400, 2, 401, 1000, 399, 0, 7, 6, 5, 4, 3, 2, 1, 900, 405, 403, 800];
    indexed(text, () => {
      for (const needle of ["ab", "cab", "zx", "q", "b"])
        for (const from of froms)
          expect(nextOccurrence(text, needle, from), `${needle} ${from}`).toBe(
            text.indexOf(needle, from),
          );
    });
  });

  it("is linear for many substrings searched for once each (heredoc tags)", () => {
    // each unit opens with a tag of its own and closes it: one table per tag would be O(n) each.
    // (A needle that doesn't occur still scans to the end each time: callers bound such searches.)
    const make = (n: number) => {
      let s = "";
      for (let i = 0; s.length < n; i++) s += `<<T${i}\nx\nT${i}\n`;
      return s;
    };
    const run = (text: string) =>
      indexed(text, () => {
        for (let i = 0, k = 0; ; i++) {
          k = text.indexOf("<<", k);
          if (k < 0) break;
          nextOccurrence(text, `\nT${i}`, k);
          k += 2;
        }
      });
    const small = make(64_000);
    const large = make(256_000);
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
    expect(b / Math.max(a, 2), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
  }, 120_000);
});
