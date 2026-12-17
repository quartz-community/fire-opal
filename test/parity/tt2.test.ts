import { describe, expect, it } from "vitest";
import { tt2, tt2Tags } from "../../src/languages/tt2";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./tt2-pieces";

paritySuite({
  prism: "tt2",
  grammar: tt2,
  pieces: PIECES,
  files: corpus("tt2"),
  cases: 10000,
});

// prism-tt2.js's before-tokenize pattern (the tag matcher isn't part of the grammar, so the suite
// doesn't compare it): every match `replace` finds, on random input.
const TAG = /\[%[\s\S]+?%\]/g;

describe("tt2: the placeholder pattern finds what prism-tt2.js's regex finds", () => {
  it("on random input", () => {
    const random = rng(0x772);
    let hits = 0;
    for (let n = 0; n < 40000; n++) {
      const raw = randomText(random, PIECES, random() < 0.5 ? 6 : 24);
      const text = random() < 0.3 ? mutateSpaces(random, raw) : raw;
      const theirs: Array<[number, number]> = [];
      TAG.lastIndex = 0;
      for (let m = TAG.exec(text); m; m = TAG.exec(text)) theirs.push([m.index, m[0].length]);
      hits += theirs.length;
      const find = tt2Tags();
      const ours: Array<[number, number]> = [];
      for (let from = 0, m = find(text, 0); m; m = find(text, from)) {
        ours.push([m.index, m.length]);
        from = m.index + m.length;
      }
      if (JSON.stringify(ours) !== JSON.stringify(theirs))
        expect({ text, ours }).toEqual({ text, ours: theirs });
    }
    expect(hits).toBeGreaterThan(1000);
  });
});

// Long tags and long string bodies: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "[% " + "a ".repeat(70) + "%]",
  "[% '" + "a".repeat(80),
  '[% "' + "a".repeat(80),
  "[% '" + "\\'".repeat(40) + "' %]",
  '[% "' + '\\"'.repeat(40) + '" %]',
  '[% x = "' + "$a.b ".repeat(20) + '" %]',
  "[%# " + "c".repeat(80),
  "[% # " + "c".repeat(80) + " %]",
  "[% " + "a . ".repeat(40) + "b %]",
  "[% " + "[%".repeat(40),
  "'" + "#".repeat(70) + "'",
  // an unclosed quote of one kind whose scan runs through the body of a closed string of the
  // other kind: each kind's body scans have their own memo (a shared one hands the closed
  // string the unclosed one's -1)
  `[% ' x " ` + "a".repeat(300) + ` " %]`,
  `[% " x ' ` + "a".repeat(300) + ` ' %]`,
  '"' + "a".repeat(80) + '"',
  "'" + "a".repeat(80) + "'",
];

describe("tt2: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x2772);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, tt2, "tt2");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/tt2.md, "Growth").
describe("tt2: tokenizing time grows linearly", () => {
  growth("tt2", {
    // many placeholders in one markup string: Prism's walk recurses once per tag
    "tags in one text": "[% a %]",
    // Prism is quadratic on these (the tag pattern, or a comment / string start in markup
    // searched to the end each time); ours must stay linear
    "comment tags never closed": "[%#",
    "tag opens never closed": "[%[%",
    "single quotes in an unclosed tag": "[% '",
    "double quotes in an unclosed tag": '[% "',
    "comment tags holding a quote": '[%# " %]',
  });
});

// Known quadratic (docs/languages/tt2.md, "Growth"): inside one long tag, the two greedy string
// patterns swallow each other's tokens and every match starts a rematch cascade of the other
// over the rest of the tag, in Prism's algorithm itself. The engine runs the cascades too; their
// tokens have to be Prism's.
describe("tt2: rematch cascades between the two quote kinds in one tag", () => {
  for (const unit of [
    `"'`,
    `'"`,
    `"a'b`,
    `'"'`,
    `"'"`,
    `"$a'`,
    `'$a"`,
    `'a"b`,
    `#\n'"`,
    `'\n"`,
    `"\n'`,
  ])
    it(`[% + ${unit} repeated + %]`, () => {
      const text = "[% " + unit.repeat(Math.ceil(1500 / unit.length)) + " %]";
      const r = compareLanguage(text, tt2, "tt2");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    });
});
