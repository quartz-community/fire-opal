import { describe, expect, it } from "vitest";
import type { Pattern } from "../../src/core/grammar";
import { avisynth } from "../../src/languages/avisynth";
import { AVISYNTH_BUILTINS } from "../../src/languages/avisynth-words";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./avisynth-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

paritySuite({
  prism: "avisynth",
  grammar: avisynth,
  pieces: PIECES,
  files: corpus("avisynth"),
  cases: 10000,
});

describe("avisynth: every builtin-function word, as Prism's list has it", () => {
  it("builtin-function", () => {
    const re = (oracle().languages.avisynth as Record<string, { pattern: RegExp }>)[
      "builtin-function"
    ]!.pattern;
    const ours = (avisynth["builtin-function"] as Pattern).match;
    // each word in its own case, upper case, cut short, lengthened, after other text
    const variants = (w: string) => [w, w.toUpperCase(), w.slice(0, -1), `${w}x`, `${w}_`, `${w}1`];
    for (const w of AVISYNTH_BUILTINS) {
      for (const v of variants(w)) {
        for (const text of [v, ` ${v}(`, `a.${v} b`, `x${v}`]) {
          const m = re.exec(text);
          expect({ text, m: ours(text, 0) }).toEqual({
            text,
            m: m && { index: m.index, length: m[0].length },
          });
        }
      }
    }
  });
});

describe("avisynth: tokenizing time grows linearly", () => {
  // Prism is quadratic on these (docs/languages/avisynth.md, "Growth"): each failing string or
  // triple-quoted string opener scans to the end of its line or the text, and each comment
  // opener inside a string is matched and then swallowed again
  growth("avisynth", {
    "strings that open line comments": '"#',
    "strings that open block comments": '"/*',
    "strings escaping their closing quote": '"a\\',
    "triple quotes then a block comment": '"""/*',
    "triple quotes then a line comment": '"""#',
    "strings before triple quotes": '"x"""',
    "four quotes": '""""a',
    "unclosed strings, one per line": '"\n',
    "unclosed [* comments with a quote": '[*"',
  });
});
