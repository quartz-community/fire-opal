import { describe, expect, it } from "vitest";
import { latte, latteTags, markupLatte } from "../../src/languages/latte";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./latte-pieces";
import { oracle } from "./oracle";
import { paritySuite } from "./suite";

// prism-latte.js's markup (`markupLatte` there) lives in the component's closure: its
// before-tokenize hook sets it as `env.grammar`. Run the hook once to get it, and give it a name
// so that its matchers are compared with their regexes too (`also`).
const Prism = oracle();
const env = { code: "", grammar: Prism.languages.latte, language: "latte" };
Prism.hooks.run("before-tokenize", env);
(Prism.languages as Record<string, unknown>)["latte-markup"] = env.grammar;

paritySuite({
  prism: "latte",
  grammar: latte,
  pieces: PIECES,
  also: [["latte-markup", markupLatte]],
  files: corpus("latte"),
  cases: 10000,
});

// prism-latte.js's placeholder pattern, as its before-tokenize hook has it
const LATTE_PATTERN =
  /\{\*[\s\S]*?\*\}|\{[^'"\s{}*](?:[^"'/{}]|\/(?![*/])|("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\*(?:[^*]|\*(?!\/))*\*\/)*\}/g;

describe("Latte: the placeholder pattern", () => {
  it("finds what prism-latte.js's lattePattern finds, match after match", () => {
    const random = rng(0x1a7);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const theirs: Array<[number, number]> = [];
      text.replace(LATTE_PATTERN, (m: string, _q: string, index: number) => {
        theirs.push([index, m.length]);
        return m;
      });
      const find = latteTags();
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

// Long tags, strings and comments: memoized scans record only after 64 steps, the text index
// starts at 256 characters.
const LONG_PIECES = [
  ...PIECES,
  "{a " + "b ".repeat(70) + "}",
  "{a " + "b ".repeat(70),
  "{a '" + "\\'".repeat(40) + "'}",
  '{a "' + "x ".repeat(40) + '"}',
  '{a "' + "x ".repeat(40),
  "{a /* " + "c ".repeat(40) + "*/}",
  "{a /* " + "c ".repeat(40),
  "{* " + "c".repeat(80),
  "{* " + "c".repeat(80) + " *}",
  '<p n:a="' + "$a ".repeat(30) + '">',
  "<p n:a='" + "$a ".repeat(30),
];

describe("Latte: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x1a8);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, latte, "latte");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/latte.md, "Growth").
describe("Latte: tokenizing time grows linearly", () => {
  growth("latte", {
    // the placeholder pattern: unclosed `/*` and `{*` searched to the end from every `{`
    "unclosed block comments in tags": "{a /*",
    "unclosed comments": "{*",
    "a comment opener in a string": '{a "/*',
    "a string in a tag, then a comment opener": '{a "x" /*',
    // every `{` fails at the next one
    "nested braces": "{{a}",
    // many tags in one markup string: the hook's walk recurses once per tag and copies each level
    "many tags in one markup string": "{a}",
    "empty comments": "{*}",
    // n: attributes whose quoted value never closes, and tags in unquoted values
    "n: attributes with unclosed values": '<p n:a="',
    "n: attributes with unclosed single-quoted values": "<p n:a='\"",
    "tags in n: attribute values": "<p n:x={a}",
    // no tag (each fails at the next `{`): markup's tag pattern on the `<` in between
    "heredoc openers in a tag": "{a <<<E\n",
    "PHP openers in a tag": "{a <?php",
  });
});
