import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { qore } from "../../src/languages/qore";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./qore-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "qore", grammar: qore, pieces: PIECES, files: corpus("qore"), cases: 10000 });

// The first five are quadratic in Prism (docs/languages/qore.md, "Growth"): an unclosed `/*` scans
// to the end at every opener, and a multi-line string swallows the comments inside it, after
// which the comments after it are searched again. The rest guard ours: escaped quotes, a quote in
// a comment (a string search from inside a token), hex runs that give back to a `\b`. Ours looks
// closes up and memoizes string bodies from quote to quote.
describe("qore: tokenizing time grows linearly", () => {
  growth("qore", {
    '"/* repeated': '"/*',
    '/*" repeated': '/*"',
    "'/* repeated": "'/*",
    "\"'/* repeated": "\"'/*",
    '"#\\n"/* repeated': '"#\n"/*',
    "'\\' repeated": "'\\'",
    "0x1- repeated": "0x1-",
    "0x- repeated": "0x-",
    "\"' repeated": "\"'",
    '#"\\n repeated': '#"\n',
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// Unclosed strings over escaped quotes: every opening quote scans the escaped quotes after it to
// the end (quadratic in Prism). Ours memoizes the string body from quote to quote; without the
// memo these are quadratic too (8k -> 32k: ~16x, and 6 s at 32k). Fixed sizes rather than
// `growth`: its sizes adapt to ours' time and its re-measure at 4x the size would take tens of
// minutes on a quadratic scan, so a regression would hang the suite instead of failing it.
describe("qore: escaped quotes after unclosed strings", () => {
  const run = tokenizerFor("qore")!;
  for (const unit of ['\\"', '"\\', "\\'", "\\'\""]) {
    it(`${JSON.stringify(unit)} repeated: time grows linearly`, () => {
      const small = unit.repeat(Math.ceil(8_000 / unit.length));
      const large = unit.repeat(Math.ceil(32_000 / unit.length));
      run(small); // warm up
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
    }, 180_000);
  }
});
