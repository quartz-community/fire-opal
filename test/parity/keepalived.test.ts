import { describe, expect, it } from "vitest";
import type { Pattern } from "../../src/core/grammar";
import { CONSTANT_WORDS, PROPERTY_WORDS, keepalived } from "../../src/languages/keepalived";
import { growth } from "../growth-helper";
import { PIECES } from "./keepalived-pieces";
import { corpus } from "./corpus";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "keepalived",
  grammar: keepalived,
  pieces: PIECES,
  files: corpus("keepalived"),
  cases: 10000,
});

/** Prism's regex for `type`, as Prism runs it (no lookbehind on these). */
function prismMatch(type: string, text: string) {
  const p = (oracle().languages.keepalived as Record<string, RegExp | { pattern: RegExp }>)[type]!;
  const re = p instanceof RegExp ? p : p.pattern;
  const m = re.exec(text);
  return m ? { index: m.index, length: m[0].length } : null;
}

describe("keepalived: every property and constant, as Prism's word lists have them", () => {
  const SPECIAL = [
    "flag-1",
    "flag-2",
    "flag-3",
    "mh-fallback",
    "mh-port",
    "sh-fallback",
    "sh-port",
    "keepalived.conf",
    "keepalived_conf",
    "keepalived conf",
  ];
  // each word as written, in upper case, cut short, lengthened, after a word character, in a line
  const variants = (w: string) => [
    w,
    w.toUpperCase(),
    w.toLowerCase(),
    w.slice(0, -1),
    `${w}x`,
    `${w}_`,
    `${w}1`,
    `${w}-`,
    `x${w}`,
    `-${w}`,
    `  ${w} 1\n`,
  ];
  for (const type of ["property", "constant"]) {
    it(type, () => {
      const ours = (keepalived[type] as Pattern).match;
      for (const w of [...PROPERTY_WORDS, ...CONSTANT_WORDS, ...SPECIAL]) {
        for (const text of variants(w)) {
          expect({ text, m: ours(text, 0) }).toEqual({ text, m: prismMatch(type, text) });
        }
      }
    });
  }
});

describe("keepalived: ip on random addresses", () => {
  // short texts of address parts: hex digits, colons, dots, slashes, other word characters
  const PARTS = ["1", "2", "25", "255", "256", "0", "00", "199", "a", "F", "ff", "dead", "beef0"];
  const SEPARATORS = [":", ":", "::", ".", ".", "/", "/1", "/24", "/128", "/1234", " ", "g", "-"];
  it("matches Prism's regex", () => {
    const ours = (keepalived.ip as Pattern).match;
    let seed = 7;
    const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
    const pick = <T>(list: readonly T[]) => list[Math.floor(random() * list.length)]!;
    for (let n = 0; n < 60000; n++) {
      let text = random() < 0.3 ? pick(SEPARATORS) : "";
      const parts = 1 + Math.floor(random() * 11);
      for (let k = 0; k < parts; k++) text += pick(PARTS) + (k < parts - 1 ? pick(SEPARATORS) : "");
      if (random() < 0.3) text += pick(SEPARATORS);
      expect({ text, m: ours(text, 0) }).toEqual({ text, m: prismMatch("ip", text) });
    }
  });
});

describe("keepalived: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/keepalived.md, "Growth"): rematch cascades of its
  // two greedy patterns, strings and comments swallowing each other's openers, and `email`'s
  // `[\w-]+@` giving back a long run of `[\w-]` one character at a time looking for an `@`
  growth("keepalived", {
    "a string, a comment in quotes, a string": `"'#'"`,
    "strings and a comment opener between quotes": `"!"'`,
    "the same, quotes swapped": `'"#"'`,
    "the same, quotes swapped (comment opener)": `'!'"`,
    "a run of word characters without an @": "a",
    "a run of word characters and hyphens without an @": "a-",
    "an unclosed string on every line": `"a\n`,
  });
});
