import { describe, expect, it } from "vitest";
import { handlebars } from "../../src/languages/handlebars";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { PIECES } from "./handlebars-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "handlebars",
  grammar: handlebars,
  pieces: PIECES,
  files: corpus("handlebars"),
  cases: 10000,
});

// Long string bodies and long tags: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts. Under the aliases the grammar
// runs on the whole code (where strings are scanned on the text a fragment is part of); under
// the id, on each tag.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  '"' + "a".repeat(70),
  "'" + "a ".repeat(40),
  '"' + "a ".repeat(40) + '"',
  "'" + "\\'".repeat(40),
  '"' + '\\"'.repeat(40),
  "'" + "x".repeat(70) + "'",
  "\\'".repeat(40),
  '\\"'.repeat(40),
  "'a'".repeat(25),
  '"' + "'".repeat(70),
  "{{" + "a ".repeat(70) + "}}",
  "{{{" + '"'.repeat(70),
  "{{!" + "c".repeat(80),
  "[" + "a".repeat(80),
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Handlebars: tokens are Obsidian's on long random input", () => {
  for (const name of ["handlebars", "hbs", "mustache"]) {
    it(`texts of 256 characters and more (${name})`, () => {
      const random = rng(0x4b + name.length);
      for (let n = 0; n < 1500; n++) {
        let text = "";
        const pieces = 8 + Math.floor(random() * 40);
        for (let i = 0; i < pieces || text.length < 256; i++)
          text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
        if (random() < 0.3) text = mutateSpaces(random, text);
        const r = compareLanguage(text, handlebars, name);
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }, 120_000);
  }
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically, or overflows its stack,
// and ours must stay linear (Prism's times in docs/languages/handlebars.md, "Growth").
describe("Handlebars: tokenizing time grows linearly", () => {
  growth("handlebars", {
    // many placeholders in one string: Prism's walk recurses once per placeholder
    "tags in one text": "{{a}}",
    "tags in quotes": '"{{a}}"',
    "tags after an unclosed comment": "<!--{{a}}",
    "tags in unclosed attribute values": "<a b='{{c}}",
    "tags holding a quote": "{{'}}",
    // splicing each tag in moved the rest of a long token list (ours, before)
    "tags between tags": "<b>{{a}}</b>",
    // the tag pattern: a `{{{` without `}}}` searched to the end each time
    "triple opens closed by two braces": "{{{a}}",
    "tag opens never closed": '{{"',
    "attribute values opening tags": '<a href="{{',
  });
  // under the aliases the grammar runs on the whole code
  growth("hbs", {
    // a string that fails at the end of the line, from every quote of an escaped one
    "escaped apostrophes": "\\'",
    "escaped quotes": '\\"',
    "escaped quotes then strings": "\\\"'a'",
    "unclosed brackets": "[",
    "unclosed comments": "{{!",
    "unclosed comments and quotes": '{{!"',
  });
});

describe("Handlebars: many tags in one string", () => {
  for (const unit of ["{{a}}", "{{a}}x", "<b>{{a}}</b>", "{{{a}}}{{b}}"]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300, 1500]) {
        const r = compareLanguage(unit.repeat(n), handlebars, "handlebars");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
