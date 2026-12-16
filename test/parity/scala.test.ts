import { describe, expect, it } from "vitest";
import { scala } from "../../src/languages/scala";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, rng } from "./fuzz";
import { PIECES } from "./scala-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "scala",
  grammar: scala,
  pieces: PIECES,
  files: corpus("scala"),
  cases: 10000,
});

// Long bodies: the text index (texts of 256 characters or more) and memoized scans (more than
// 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  '"' + "a ".repeat(40) + '"',
  '"' + "\\'".repeat(40),
  "'" + '\\"'.repeat(40),
  "'" + "a".repeat(70),
  "'" + "a ".repeat(40) + "'",
  '"""' + "x".repeat(70),
  '"""' + "x".repeat(70) + '"""',
  's"' + "a".repeat(70),
  's"' + "a $x ".repeat(20) + '"',
  's"' + '$"'.repeat(40),
  's"""' + "a\n".repeat(40),
  's"""' + "a ${b} ".repeat(15) + '"""',
  's"""' + '$""'.repeat(30),
  's"' + "${" + "a".repeat(70),
  's"' + "${" + "a {b} ".repeat(20) + "}" + '"',
  "${" + "x".repeat(70),
  "/*" + "c".repeat(80),
  "//" + "c".repeat(80) + "\n",
  "/**" + " *\n".repeat(40),
  "/** {@code " + 's"$x" '.repeat(15),
];

describe("Scala: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x5ca1a);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      const r = compareLanguage(text, scala, "scala");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

describe("Scala: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/scala.md, "Growth"): its string regex tries
  // each quote, and each runs to the end of the line; ours are memoized
  growth("scala", {
    "escaped double quotes on one line": '\\"',
    "escaped single quotes on one line": "\\'",
    "escaped quotes after words": 'a\\"',
  });
});

// Prism's own rematch cascades (docs/languages/scala.md, "Growth"): the engine runs Prism's
// algorithm step for step, so these stay quadratic: the tokens must be Prism's (timings in
// docs/languages/scala.md, not tested here).
const CASCADES = ["'\"", "\"'", "'\\'", 's"\\$"', 's""""x""""', '"""\'', "s\"'", 'x""""', 's"$"'];

describe("Scala: Prism's quadratic rematch cascades", () => {
  for (const unit of CASCADES) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300]) {
        const r = compareLanguage(unit.repeat(n), scala, "scala");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
