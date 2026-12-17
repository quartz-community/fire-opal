import { describe, expect, it } from "vitest";
import { erb, erbTags } from "../../src/languages/erb";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./erb-pieces";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "erb",
  grammar: erb,
  pieces: PIECES,
  files: corpus("erb"),
  cases: 10000,
});

// prism-erb.js's before-tokenize pattern (the tag matcher isn't part of the grammar, so the suite
// doesn't compare it): every match `replace` finds, on random input.
const TAG =
  /<%=?(?:[^\r\n]|[\r\n](?!=begin)|[\r\n]=begin\s(?:[^\r\n]|[\r\n](?!=end))*[\r\n]=end)+?%>/g;

function allMatches(
  find: (text: string, from: number) => { index: number; length: number } | null,
  text: string,
) {
  const out: Array<[number, number]> = [];
  for (let from = 0; from <= text.length;) {
    const m = find(text, from);
    if (!m) break;
    out.push([m.index, m.length]);
    from = m.length ? m.index + m.length : m.index + 1;
  }
  return out;
}

const regexFind = (text: string, from: number) => {
  TAG.lastIndex = from;
  const m = TAG.exec(text);
  return m ? { index: m.index, length: m[0].length } : null;
};

describe("erb: the tag pattern finds what prism-erb.js's regex finds", () => {
  it("on random input", () => {
    const random = rng(0xe4b);
    let hits = 0;
    for (let n = 0; n < 40000; n++) {
      const raw = randomText(random, PIECES, random() < 0.5 ? 6 : 24);
      const text = random() < 0.3 ? mutateSpaces(random, raw) : raw;
      const theirs = allMatches(regexFind, text);
      hits += theirs.length;
      const ours = allMatches(erbTags(), text);
      if (JSON.stringify(ours) !== JSON.stringify(theirs))
        expect({ text, ours }).toEqual({ text, ours: theirs });
    }
    expect(hits).toBeGreaterThan(1000);
  });
});

// Long random texts in tags: the text index (texts of 256 characters or more) and memoized scans
// only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "<%= " + "a ".repeat(70) + "%>",
  "<% " + '"'.repeat(3) + "x".repeat(70),
  "<%\n=begin\n" + "c ".repeat(60) + "\n=end\n%>",
  "\n=begin " + "c".repeat(80),
  "<%# " + "c".repeat(80),
  "<%= '" + "a".repeat(70),
];

describe("erb: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x4be);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, erb, "erb");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/erb.md, "Growth").
describe("erb: tokenizing time grows linearly", () => {
  growth("erb", {
    // many placeholders in one string: Prism's walk recurses once per placeholder
    "tags in one text": "<%= a %>",
    // the tag pattern: a `<%` that finds no `%>` scans to the end each time
    "tag opens never closed": "<%",
    "tag opens before a block never closed": "<%\n=begin ",
    "tag opens before closed blocks": "<%\n=begin\n=end\n",
    "tags holding a comment, never closed": "<% #\n",
    // markup's own patterns between the placeholders
    "tags after an unclosed comment": "<!-- <%= a %>",
    "tags holding heredoc openers": "<%= <<EOS\n",
    "tags holding a quote": '<%= "a %>',
  });
});
