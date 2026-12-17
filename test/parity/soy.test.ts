import { describe, expect, it } from "vitest";
import { soy, soyTags } from "../../src/languages/soy";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./soy-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "soy",
  grammar: soy,
  pieces: PIECES,
  files: corpus("soy"),
  cases: 10000,
});

// prism-soy.js's placeholder pattern, as the hook has it
const SOY_PATTERN = /\{\{.+?\}\}|\{.+?\}|\s\/\/.*|\/\*[\s\S]*?\*\//g;

describe("Soy: the placeholder pattern", () => {
  it("finds what prism-soy.js's soyPattern finds, match after match", () => {
    const random = rng(0x50);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const theirs: Array<[number, number]> = [];
      SOY_PATTERN.lastIndex = 0;
      for (let m = SOY_PATTERN.exec(text); m; m = SOY_PATTERN.exec(text))
        theirs.push([m.index, m[0].length]);
      const find = soyTags();
      const ours: Array<[number, number]> = [];
      for (let from = 0, m = find(text, 0); m; m = find(text, from)) {
        ours.push([m.index, m.length]);
        from = m.index + m.length;
      }
      if (JSON.stringify(ours) !== JSON.stringify(theirs))
        expect({ text, ours }).toEqual({ text, ours: theirs });
    }
  });
});

// Long tags, comments and string bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "{" + "a ".repeat(70) + "}",
  "{{" + "$a ".repeat(40) + "}}",
  "{" + '"' + "a".repeat(80),
  "{x '" + "\\'".repeat(40) + "'}",
  '{x "' + "a ".repeat(40) + '"}',
  "{$a[" + "b ".repeat(40) + "]}",
  "{$a[" + "b".repeat(80),
  "/* " + "c".repeat(80),
  "/* " + "{$a} ".repeat(20) + "*/",
  " // " + "{$a}".repeat(20),
  "{literal}" + "{$a}".repeat(20),
  "{" + "{".repeat(70) + "if}",
  "{" + "|".repeat(70) + "}",
  // a long tag whose unclosed string of one kind passes over a closed string of the other kind
  // (each quote kind's scan has its own memo)
  "{\"x '" + "a ".repeat(140) + "'}",
  "{'x \"" + "a ".repeat(140) + '"}',
];

describe("Soy: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x53);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, soy, "soy");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically, or overflows the stack, and
// ours must stay linear (Prism's times in docs/languages/soy.md, "Growth").
describe("Soy: tokenizing time grows linearly", () => {
  growth("soy", {
    // the placeholder pattern: each `{` searched to the line's end, each `/*` to the text's end
    "unclosed double braces": "{{a}",
    "unclosed braces on one line": "{{{",
    "unclosed comments and braces": "/*{",
    "braces and unclosed comments": "{/*",
    "unclosed comments and line comments": "/* //",
    // a `//` inside a tag: the tag ends at the first `}`, the line comment runs on
    "line comments in tags": "{ //}",
    "line comments in double-brace tags": "{{ //}",
    "line comments in strings in tags": '{" //"}',
    // braces without a `}` (no tags), each searched to the end by Prism
    "unclosed braces with brackets": "{$a[",
    // many tags in one markup string: Prism's walk recurses once per tag (stack overflow at 64k)
    "many tags in one markup string": "{@ param a}",
    "many command tags": "{delpackage pkg}",
    "many closing tags": "{/switch}",
  });
});
