import { describe, expect, it } from "vitest";
import { apacheconf } from "../../src/languages/apacheconf";
import { APACHECONF_BLOCKS, APACHECONF_DIRECTIVES } from "../../src/languages/apacheconf-words";
import type { Pattern } from "../../src/core/grammar";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./apacheconf-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "apacheconf",
  grammar: apacheconf,
  pieces: PIECES,
  files: corpus("apacheconf"),
  cases: 10000,
});

/** Prism's regex for `type`, run as Prism runs a lookbehind pattern. */
function prismMatch(type: string, text: string) {
  const p = (
    oracle().languages.apacheconf as Record<string, { pattern: RegExp; lookbehind?: boolean }>
  )[type]!;
  const m = p.pattern.exec(text);
  if (!m) return null;
  const skip = p.lookbehind && m[1] ? m[1].length : 0;
  return { index: m.index + skip, length: m[0].length - skip };
}

describe("apacheconf: every directive and block name, as Prism's word lists have them", () => {
  // each word in its own case, upper and lower case, cut short, lengthened, after an indent
  const variants = (w: string) => [w, w.toUpperCase(), w.slice(0, -1), `${w}x`, `${w}_`, `${w}1`];
  const ours = (type: string) => (apacheconf[type] as Pattern).match;

  it("directive-inline", () => {
    for (const w of APACHECONF_DIRECTIVES) {
      for (const v of variants(w)) {
        for (const text of [v, `  ${v} a`, `\t${v}\n`, `x\n${v}`, `x ${v}`]) {
          expect({ text, m: ours("directive-inline")(text, 0) }).toEqual({
            text,
            m: prismMatch("directive-inline", text),
          });
        }
      }
    }
  });

  it("directive-block", () => {
    for (const w of [...APACHECONF_BLOCKS, ...APACHECONF_DIRECTIVES.slice(0, 40)]) {
      for (const v of variants(w)) {
        for (const text of [`<${v}>`, `</${v} a>`, `<${v} "x">y`, `<${v}`]) {
          expect({ text, m: ours("directive-block")(text, 0) }).toEqual({
            text,
            m: prismMatch("directive-block", text),
          });
        }
      }
    }
  });
});

describe("apacheconf: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/apacheconf.md, "Growth"): its regexes try each
  // start on a long line and run to the line's end from each; ours skip the rest of the line
  growth("apacheconf", {
    "one long line without $ or ^": "a ",
    "block names without > on one line": "<If ",
    "closing block names without > on one line": "</Directory ",
    "a block name and quotes without > on one line": "<If '",
    "unfinished flags on one line": "[a,",
    "colons on one line": ":",
  });
});
