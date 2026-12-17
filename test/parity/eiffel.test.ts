import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { eiffel } from "../../src/languages/eiffel";
import { growth } from "../growth-helper";
import { PIECES } from "./eiffel-pieces";
import { corpus } from "./corpus";
import { paritySuite } from "./suite";

paritySuite({
  prism: "eiffel",
  grammar: eiffel,
  pieces: PIECES,
  files: corpus("eiffel"),
  cases: 10000,
});

// a line string that swallows the comment its `--` starts, on one line: Prism's rematch cascade
// finds the rest of the line as a comment again after each string (quadratic in Prism)
describe("eiffel: tokenizing time grows linearly", () => {
  growth("eiffel", {
    'strings swallowing comments: "--[ a ]-"': '"--[ a ]-"',
    'strings swallowing comments: print"--[ a ]-"': 'print"--[ a ]-"',
  });
});

// Many quotes before one far `[` (not periodic, so not in the growth search): each quote's
// delimiter runs to that `[`. Building and caching each closing string took memory quadratic in
// the number of quotes (2.2 GB at 128k characters, out of memory at 256k), though the time grew
// only ~5x per 4x of text: the heap is capped in a child process, as an out-of-memory error can't
// be caught. The times guard the search that replaced it (a head and a check in place).
describe("eiffel: long delimiters before one far `[`", () => {
  it("takes little memory (256k characters in a 256 MB heap)", () => {
    const src = (path: string) => JSON.stringify(fileURLToPath(new URL(path, import.meta.url)));
    const code = `const { tokenize } = await import(${src("../../src/core/tokenize.ts")});
        const { eiffel } = await import(${src("../../src/languages/eiffel.ts")});
        tokenize('"'.repeat(128000) + "[" + "x".repeat(128000), eiffel);`;
    const r = spawnSync(
      process.execPath,
      ["--max-old-space-size=256", "--import", "tsx", "--input-type=module", "-e", code],
      { timeout: 120_000, encoding: "utf8" },
    );
    expect(r.status, r.stderr.slice(-500)).toBe(0);
  }, 180_000);
  const run = tokenizerFor("eiffel")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  const inputs: Record<string, (n: number) => string> = {
    'quotes, "[", x': (n) => '"'.repeat(n) + "[" + "x".repeat(n),
    'quotes, "[", "]x"': (n) => '"'.repeat(n) + "[" + "]x".repeat(n / 2),
    'quotes, "[", quotes': (n) => '"'.repeat(n) + "[" + '"'.repeat(n),
    '"a", "[", x': (n) => '"a'.repeat(n / 2) + "[" + "x".repeat(n),
    '"{", "[", x': (n) => '"{'.repeat(n / 2) + "[" + "x".repeat(n),
  };
  for (const [name, make] of Object.entries(inputs)) {
    it(
      name,
      () => {
        const small = make(16_000);
        const large = make(64_000);
        run(small);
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
        expect(b / Math.max(a, 2), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
      },
      180_000,
    );
  }
});
