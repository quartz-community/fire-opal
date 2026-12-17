import { describe, expect, it } from "vitest";
import type { Pattern } from "../../src/core/grammar";
import { nsis } from "../../src/languages/nsis";
import { NSIS_DIRECTIVES, NSIS_KEYWORDS, NSIS_PROPERTIES } from "../../src/languages/nsis-words";
import { growth } from "../growth-helper";
import { PIECES } from "./nsis-pieces";
import { corpus } from "./corpus";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({ prism: "nsis", grammar: nsis, pieces: PIECES, files: corpus("nsis"), cases: 10000 });

type PrismPattern = RegExp | { pattern: RegExp; lookbehind?: boolean };

/** Prism's regex for `type`, run as Prism runs a pattern (its lookbehind group left out). */
function prismMatch(type: string, text: string) {
  const value = (oracle().languages.nsis as Record<string, PrismPattern>)[type]!;
  const p = value instanceof RegExp ? { pattern: value, lookbehind: false } : value;
  const m = new RegExp(p.pattern.source, p.pattern.flags).exec(text);
  if (!m) return null;
  const skip = p.lookbehind && m[1] ? m[1].length : 0;
  return { index: m.index + skip, length: m[0].length - skip };
}

describe("nsis: every keyword, property and directive, as Prism's word lists have them", () => {
  // each word as written, in other cases, cut short, lengthened
  const variants = (w: string) => [
    w,
    w.toUpperCase(),
    w.toLowerCase(),
    w.slice(0, -1),
    `${w}x`,
    `${w}_`,
    `${w}1`,
    `${w}.`,
  ];
  const ours = (type: string) => (nsis[type] as Pattern).match;
  const check = (type: string, texts: string[]) => {
    for (const text of texts) {
      expect({ text, m: ours(type)(text, 0) }).toEqual({ text, m: prismMatch(type, text) });
    }
  };

  it("keyword", () => {
    for (const w of NSIS_KEYWORDS) {
      for (const v of variants(w))
        check("keyword", [v, `  ${v} a`, `\t${v}\n`, `x\n${v}`, `x ${v}`]);
    }
  });
  it("property", () => {
    for (const w of NSIS_PROPERTIES) {
      for (const v of variants(w)) check("property", [v, ` ${v} `, `a${v}`, `$${v}`, `${v}é`]);
    }
  });
  it("important", () => {
    for (const w of NSIS_DIRECTIVES) {
      for (const v of variants(w)) {
        check("important", [`!${v}`, `  !${v} a`, `x\n\t!${v}`, `x !${v}`]);
      }
    }
  });
});

describe("nsis: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/nsis.md, "Growth"): each string swallows the
  // comment that starts inside it, and the comment found again after it runs to the end of the
  // line (a rematch cascade); or a string opener scans an escaped tail that the next one scans
  // again. Ours find line ends by lookup and remember string scans.
  growth("nsis", {
    'a string swallowing a "#" comment, on one line': '"#',
    "a string swallowing a '#' comment, on one line": "'#",
    'a string swallowing a ";" comment, on one line': '";',
    "escaped double quotes on one line": '\\"',
    "escaped single quotes on one line": "\\'",
    "an unclosed string ending in a backslash, repeated": '"a\\',
    "a block comment opener before a quote": '/*"',
    "an escaped quote before a block comment opener": '\\"/*',
  });
});
