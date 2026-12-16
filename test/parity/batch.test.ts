import { describe, expect, it } from "vitest";
import { tokenizerFor } from "../../src/languages";
import { batch } from "../../src/languages/batch";
import { growth } from "../growth-helper";
import { PIECES } from "./batch-pieces";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "batch",
  grammar: batch,
  pieces: PIECES,
  files: corpus("batch"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "\n".repeat(70),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"\\"' + "a".repeat(70),
  '"' + '""'.repeat(40),
  '"' + '\\"'.repeat(40),
  "echo " + "x".repeat(70),
  "echo " + "-".repeat(70),
  "echo --" + "a-".repeat(40),
  "rem " + "r".repeat(70),
  "rem " + "^\n".repeat(40),
  "set /a " + "a".repeat(70),
  "for" + " /a:x".repeat(20) + " x in (" + "y".repeat(40),
  "for" + " /a".repeat(30),
  "if" + " /i:x".repeat(20) + " a==b",
  'if "' + "q".repeat(70),
  "::" + "c".repeat(80),
  ":" + "l".repeat(80),
  "echo !" + "v".repeat(70),
  "echo %" + "v".repeat(70),
];

describe("batch: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xba7);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, batch, "batch");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  });
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/batch.md, "Growth").
describe("batch: tokenizing time grows linearly", () => {
  growth("batch", {
    // an option's value holds the next `(for`: each start walks the options to the end
    "for options whose values hold the next for": "(for /a:x",
    "for options that are question marks": "(for /? /? x",
    // `[^)]+` runs to the end at each start without a `)`
    "for without a closing parenthesis": "(for x in (",
    "if options whose values hold the next if": "if /a:x(",
  });
});

// One long run in a single command: `--[a-z-]+\b` scanned to the run's end from each `-`
// (Prism: 12 ms at 4k, 186 ms at 16k), `\w+(?=…=)` from each word character in SET.
describe("batch: tokenizing time grows linearly in one long run", () => {
  const run = tokenizerFor("batch")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  for (const [name, prefix, unit] of [
    ["dashes after a command", "echo ", "-"],
    ["double dashes after a command", "echo ", "--"],
    ["a word in SET without =", "set /a ", "a"],
  ] as const)
    it(
      name,
      () => {
        let size = 16_000;
        let small = prefix + unit.repeat(size / unit.length);
        run(small);
        while (cpu(() => run(small)) < 20 && size < 1_000_000) {
          size *= 4;
          small = prefix + unit.repeat(size / unit.length);
        }
        const large = prefix + unit.repeat((size * 4) / unit.length);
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
});
