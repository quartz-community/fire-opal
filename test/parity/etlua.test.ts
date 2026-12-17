import { describe, expect, it } from "vitest";
import { etlua, etluaTags } from "../../src/languages/etlua";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./etlua-pieces";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "etlua",
  grammar: etlua,
  pieces: PIECES,
  files: corpus("etlua"),
  cases: 10000,
});

// prism-etlua.js's placeholder pattern (its before-tokenize hook), as `replace` runs it
const ETLUA_PATTERN = /<%[\s\S]+?%>/g;

function prismTags(code: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  code.replace(ETLUA_PATTERN, (m: string, index: number) => {
    out.push([index, m.length]);
    return m;
  });
  return out;
}

function ourTags(code: string): Array<[number, number]> {
  const find = etluaTags();
  const out: Array<[number, number]> = [];
  for (let from = 0; from <= code.length;) {
    const m = find(code, from);
    if (!m) break;
    out.push([m.index, m.length]);
    from = m.length ? m.index + m.length : m.index + 1;
  }
  return out;
}

// Long tags, strings, comments and long brackets: the text index (texts of 256 characters or
// more) and memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "x\n".repeat(40),
  "<% " + "a ".repeat(40) + "%>",
  "<%= " + "'x' .. ".repeat(15) + "%>",
  "<%- " + "c".repeat(80) + " -%>",
  "<% --[[ " + "c".repeat(80) + " %>",
  "<% [==[ " + "s ".repeat(40),
  "<%" + "%".repeat(70),
  "<%" + "x".repeat(70),
  "<%".repeat(40),
  "%>".repeat(40),
  "'" + "a ".repeat(40),
  '"' + "a".repeat(70),
  "-- " + "c".repeat(80),
  "<!--" + "c".repeat(80),
  "<div " + 'a="1" '.repeat(15) + ">",
  "1".repeat(70),
];

describe("etlua: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0xe71);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, etlua, "etlua");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 300_000);
});

describe("etlua: the placeholder pattern finds what prism-etlua.js's does", () => {
  it("on random input", () => {
    const random = rng(0x7e1);
    let hits = 0;
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const theirs = prismTags(text);
      hits += theirs.length;
      expect({ text, tags: ourTags(text) }).toEqual({ text, tags: theirs });
    }
    expect(hits).toBeGreaterThan(1000);
  });
  it("on long random input", () => {
    const random = rng(0x81e);
    for (let n = 0; n < 2000; n++) {
      let text = "";
      while (text.length < 300 + n) text += randomText(random, LONG_PIECES, 24);
      expect({ text, tags: ourTags(text) }).toEqual({ text, tags: prismTags(text) });
    }
  }, 300_000);
});

describe("etlua: many tags in one string", () => {
  for (const unit of ["<%a%>", "<%= a %>x", "<b><%- a -%></b>", '"<%a%>"', "<!--<%-- a%>"]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300, 1500]) {
        const r = compareLanguage(unit.repeat(n), etlua, "etlua");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically, and ours must stay linear
// (Prism's times in docs/languages/etlua.md, "Growth").
describe("etlua: tokenizing time grows linearly", () => {
  growth("etlua", {
    // many placeholders in one string: Prism's walk recurses once per placeholder
    "tags in one text": "<%a%>",
    "tags in quotes": '"<%a%>"',
    "tags after an unclosed comment": "<!--<%a%>",
    "tags between tags": "<b><%= a %></b>",
    // the tag pattern: a `<%` without `%>` searched to the end each time
    "tag opens never closed": "<%a",
  });
});
