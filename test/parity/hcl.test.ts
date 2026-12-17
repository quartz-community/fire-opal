import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { hcl } from "../../src/languages/hcl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./hcl-pieces";
import { paritySuite } from "./suite";

paritySuite({ prism: "hcl", grammar: hcl, pieces: PIECES, files: corpus("hcl"), cases: 10000 });

// Prism is quadratic on these (16k -> 64k characters: 13x to 16x, docs/languages/hcl.md): every
// `<<A` that doesn't close searches the lines after it for `A` to the end of the text, and the
// greedy heredoc is searched again after every string. Ours looks the closing line up in a table
// of the text's lines (`heredocClose`).
describe("hcl: unclosed heredocs stay linear", () => {
  growth("hcl", {
    "<<A\\n repeated": "<<A\n",
    '"<<A\\n repeated (strings between them)': '"<<A\n',
    '<<A\\n#"\\n repeated (comments and strings)': '<<A\n#"\n',
    '#<<A\\n" repeated': '#<<A\n"',
  });
});

// Prism is quadratic on these too (16k -> 64k: 11x to 12x): strings over block comments and
// interpolations that don't close.
describe("hcl: strings over comments and unclosed interpolations stay linear", () => {
  growth("hcl", {
    '"/*"*/ repeated': '"/*"*/',
    '/*"*/" repeated': '/*"*/"',
    'a = "${" repeated': 'a = "${"',
  });
});

// Prism is quadratic on these (16k -> 64k: 12x to 17x): a quote whose body never closes is
// followed by quotes inside its own escape chain (or interpolation), and each one scans the
// chain to the end again. Ours memoizes where a body stops (`stringScan`, `interpScan`,
// `dqScan`).
describe("hcl: unclosed escape chains stay linear", () => {
  growth("hcl", {
    '"\\ repeated': '"\\',
    '"${"\\ repeated (inside an interpolation)': '"${"\\',
    '"$\\ repeated': '"$\\',
    'a = "\\ repeated': 'a = "\\',
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

// Heredoc names of many lengths (`<<A`, `<<AA`, …): `growth()` repeats one unit, so it can't
// build these. A line table rebuilt from every line per name length is O(lines × lengths), about
// n^1.5 (64k -> 1M characters: 40x to 50x; on the first, where Prism is linear, 400x slower
// than Prism at 1M; on the second Prism is n^1.5 too, each unclosed name searching the rest).
// Ours builds the trie of the lines' words one level per character (`heredocClose`). 16x the
// text is compared (linear ~16x, n^1.5 ~64x): over 4x the two differ too little.
describe("hcl: heredoc names of many lengths stay linear", () => {
  const run = tokenizerFor("hcl")!;
  const cases: Record<string, (n: number) => string> = {
    // short lines, then heredocs of lengths 1, 2, … each closing on the next line
    "short lines, then <<A\\nA\\n, <<AA\\nAA\\n, …": (n) => {
      let s = "a\n".repeat(n / 4);
      for (let k = 1; s.length < n; k++) s += `<<${"A".repeat(k)}\n${"A".repeat(k)}\n`;
      return s;
    },
    // unclosed heredocs of lengths 1, 2, …, then short lines
    "<<A\\n<<AA\\n…, then short lines": (n) => {
      let s = "";
      for (let k = 1; s.length < n / 2; k++) s += `<<${"A".repeat(k)}\n`;
      while (s.length < n) s += "a\n";
      return s;
    },
  };
  for (const [name, gen] of Object.entries(cases)) {
    it(
      name,
      () => {
        // a fresh text per run (the line table of the last text is kept)
        const time = (n: number) => {
          const t = gen(n) + "\n#" + Math.random();
          return cpu(() => run(t));
        };
        time(64_000);
        let a = Infinity;
        let b = Infinity;
        for (let i = 0; i < 3; i++) {
          a = Math.min(a, time(64_000));
          b = Math.min(b, time(1_024_000));
        }
        expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(32);
      },
      300_000,
    );
  }
});
