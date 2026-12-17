import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { gherkin } from "../../src/languages/gherkin";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./gherkin-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "gherkin",
  grammar: gherkin,
  pieces: PIECES,
  files: corpus("gherkin"),
  cases: 10000,
});

// Quadratic in Prism, linear here (docs/languages/gherkin.md). No pattern is greedy, so these
// are scans that run past a match, again on every fragment the match leaves.
describe("gherkin: linear growth", () => {
  growth("gherkin", {
    // one line: the first `'` has no unescaped `'` to close it (a scan to the end of the line),
    // and each `"a"` match leaves a fragment that starts with another such `'`
    "escaped single quotes between double-quoted strings": '\\\'"a" ',
    "escaped double quotes between single-quoted strings": "\\\"'a' ",
    // outlines: `<` without any `>`, each `<` searching to the end
    "< without >": "<",
    "<a without >": "<a",
    // CR searched for after every feature (a text without CR)
    "features on LF lines": "\nFeature:",
    // strings of one kind: the other kind searched for after every match
    "double-quoted strings only": '"a" ',
    // a quote and an escape that takes the next quote: each string scans to the end of the line
    // and fails, and the fragment after the quote starts with the next one
    "quote then backslash (double)": '"\\',
    "quote then backslash (single)": "'\\",
    // table cells with an outline that has no `>`: each `<` searches to the end
    "rows with < alone": "\n|<|",
    "rows with <a alone": "\n| <a |",
  });
});

// One long description line without a colon after a feature: Prism's inside `keyword`
// (`[^:\r\n]+:`) scans the rest of that line from every position of it. The text is one
// feature, not a repeated unit, so it has a test of its own (same measure as `growth`).
describe("gherkin: linear growth of a feature description line", () => {
  it("a description line without a colon", () => {
    const run = tokenizerFor("gherkin")!;
    const text = (n: number) => "Feature:x\n" + "a".repeat(n);
    const cpu = (f: () => unknown) => {
      const s = process.cpuUsage();
      f();
      const d = process.cpuUsage(s);
      return (d.user + d.system) / 1000;
    };
    // large enough that the small text takes a measurable time
    const small = text(1_000_000);
    const large = text(4_000_000);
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
    expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
  }, 180_000);
});
