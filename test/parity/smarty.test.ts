import { describe, expect, it } from "vitest";
import { smarty, smartyTags } from "../../src/languages/smarty";
import { corpus } from "./corpus";
import { growth } from "../growth-helper";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./smarty-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "smarty",
  grammar: smarty,
  pieces: PIECES,
  files: corpus("smarty"),
  cases: 10000,
});

// prism-smarty.js's placeholder pattern, as the hook builds it
const STRING = /"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'/.source;
const SMARTY_PATTERN = RegExp(
  /\{\*[\s\S]*?\*\}/.source +
    "|" +
    /\{php\}[\s\S]*?\{\/php\}/.source +
    "|" +
    /\{(?:[^{}"']|<str>|\{(?:[^{}"']|<str>|\{(?:[^{}"']|<str>)*\})*\})*\}/.source.replace(
      /<str>/g,
      () => STRING,
    ),
  "g",
);

describe("Smarty: the placeholder pattern", () => {
  it("finds what prism-smarty.js's smartyPattern finds, match after match", () => {
    const random = rng(0x5a);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const theirs: Array<[number, number]> = [];
      SMARTY_PATTERN.lastIndex = 0;
      for (let m = SMARTY_PATTERN.exec(text); m; m = SMARTY_PATTERN.exec(text))
        theirs.push([m.index, m[0].length]);
      const find = smartyTags();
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

// Long tags and long string bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "{" + "a ".repeat(70) + "}",
  "{" + '"' + "a".repeat(80),
  "{x '" + "\\'".repeat(40) + "'}",
  '{x "' + "a ".repeat(40) + '"}',
  '{x "' + "{$a}".repeat(20) + '"}',
  "{* " + "c".repeat(80),
  "{php}" + "$a; ".repeat(30),
  "{literal}" + "{$a}".repeat(20),
  "{" + "{a}".repeat(30) + "}",
  "{" + "{".repeat(3) + "a".repeat(70),
];

describe("Smarty: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x53);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, smarty, "smarty");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/smarty.md, "Growth").
describe("Smarty: tokenizing time grows linearly", () => {
  growth("smarty", {
    // a `{` in a string starts a block of its own, whose strings are out of step with the first
    // block's until they rejoin it (ours was quadratic too before the group scans were memoized)
    "braces in strings": '"{""a\\"b"',
    "braces in single-quoted strings": "'{''a\\'b'",
    // the placeholder pattern: unclosed comments and `{php}` blocks searched to the end each time
    "unclosed comments": "{*",
    "unclosed php blocks": "{php}",
    "unclosed comments and php blocks": "{* {php}",
    "unclosed php blocks and comments": "{php}{*",
    // strings that fail at the end of the text, from every escaped quote
    "escaped quotes in blocks": '{\\"',
    "escaped quotes before a brace": '{"\\"}',
    "nested blocks with an unclosed string": '{{"}',
    // many tags in one markup string: the hook's walk recurses once per tag and copies each level
    "many tags in one markup string": "||\\'{/literal }",
  });
});

// Known quadratic (docs/languages/smarty.md, "Growth"): inside one long tag, the two greedy string
// patterns swallow each other's tokens and every single-quoted match starts a rematch cascade of
// the double-quoted pattern over the rest of the tag, in Prism's algorithm itself. The engine
// runs the cascades too; their tokens have to be Prism's.
describe("Smarty: rematch cascades between the two quote kinds in one tag", () => {
  for (const unit of [`'"'`, `'{"{'`, `{'{"'}`, `"'"`])
    it(`{ + ${unit} repeated + }`, () => {
      const text = "{" + unit.repeat(Math.ceil(1500 / unit.length)) + "}";
      const r = compareLanguage(text, smarty, "smarty");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    });
});
