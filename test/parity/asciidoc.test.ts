import { describe, expect, it } from "vitest";
import { asciidoc } from "../../src/languages/asciidoc";
import { tokenizerFor } from "../../src/languages";
import { growth } from "../growth-helper";
import { PIECES } from "./asciidoc-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "asciidoc",
  grammar: asciidoc,
  pieces: PIECES,
  files: corpus("asciidoc"),
  cases: 10000,
});

// Prism is quadratic on all of these (each start scans to the end again); the scans are memoized
// on the whole text, so a match that cuts a new fragment doesn't start them over.
describe("AsciiDoc: tokenizing time grows linearly on Prism's quadratic inputs", () => {
  growth("asciidoc", {
    // a quote in an attribute list scans to its closing quote
    "attribute lists with an unclosed quote": '[\"',
    // `attributes` at each line start: the list's units run to the end
    "attribute lists at line starts without their ]": '\n["',
    "attribute lists with an unclosed nested [": "\n[a[",
    // `macro`: the target runs to a space or bracket, the attribute list to its `]`
    "macro names before a target without [": ":a",
    "macro names with hyphens": "a-b:c",
    "macro attribute lists without ]": 'a:["',
    // constrained quotes: the units run to the paragraph's end; ` _` units split on the way back
    "_ quotes without their end": "_a ",
    "* quotes without their end": "*a ",
    "' quotes without their end": "'a ",
    "backtick quotes without their end": "`a ",
    // each match cuts a new fragment, and the next quote scans the same units again
    "_ quotes between matches": "_a *b* ",
    "backtick quotes between matches": "`a *b* ",
    // unconstrained quotes: `.+?` over the lines of a paragraph to the closer
    "`` quotes without ''": "``a\n",
    "{ without }": "{a",
    "[[[ without ]]]": "[[[a",
    "<< without >>": "<<a",
    "((( without )))": "(((a",
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// As `growth`, with a token after the repeated text: the text before it is one fragment that
// ends before the text does, and each quote's units run past that fragment's end. Each match
// leaves a new fragment that ends at the same place, and the units are scanned again up to it.
describe("AsciiDoc: tokenizing time grows linearly before a token that ends the text", () => {
  const run = tokenizerFor("asciidoc")!;
  const cases: Record<string, [unit: string, end: string]> = {
    "_ quotes between matches, then a callout": ["_a *b* ", "<1>"],
    "* quotes between matches, then a macro": ["*a _b_ ", "x:y[]"],
    "' quotes between matches, then a callout on its own line": ["'a *b* ", "\n<1>"],
    "_ quotes between [[…]], then a callout": ["_a [[b]] ", "<1>"],
  };
  for (const [name, [unit, end]] of Object.entries(cases)) {
    it(
      name,
      () => {
        const text = (size: number) => unit.repeat(Math.ceil(size / unit.length)) + end;
        let size = 16_000;
        let small = text(size);
        run(small); // warm up
        while (cpu(() => run(small)) < 20 && size < 1_000_000) {
          size *= 4;
          small = text(size);
        }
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
        }
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
  }
});
