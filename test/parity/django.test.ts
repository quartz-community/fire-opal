import { describe, expect, it } from "vitest";
import { django } from "../../src/languages/django";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { PIECES } from "./django-pieces";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { paritySuite } from "./suite";

paritySuite({
  prism: "django",
  grammar: django,
  pieces: PIECES,
  files: corpus("django"),
  cases: 10000,
});

// Long string bodies and long tags: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts. Under both names the grammar
// runs on each tag.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  "{{ " + "a ".repeat(70) + "}}",
  "{% " + "'".repeat(70),
  "{{ " + '"' + "a".repeat(70),
  "{% '" + "a ".repeat(40) + "' %}",
  "{{ '" + "\\'".repeat(40) + " }}",
  '{{ "' + '\\"'.repeat(40) + '" }}',
  "{{ " + "\\'".repeat(40) + " }}",
  "{% " + "'a'".repeat(25) + " %}",
  "{# " + "c".repeat(80),
  "{{" + "1.5 ".repeat(30) + "}}",
  "{% x " + "is not ".repeat(20) + "y %}",
  "{%" + "{%".repeat(40),
  "{{" + "{{".repeat(40),
];

describe("Django: tokens are Obsidian's on long random input", () => {
  for (const name of ["django", "jinja2"]) {
    it(`texts of 256 characters and more (${name})`, () => {
      const random = rng(0x4b + name.length);
      for (let n = 0; n < 1500; n++) {
        let text = "";
        const pieces = 8 + Math.floor(random() * 40);
        for (let i = 0; i < pieces || text.length < 256; i++)
          text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
        if (random() < 0.3) text = mutateSpaces(random, text);
        const r = compareLanguage(text, django, name);
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    }, 120_000);
  }
});

describe("Django: many tags in one string", () => {
  for (const unit of ["{{a}}", "{%a%}x", "<b>{# c #}</b>", "{% if 'x' %}{{y}}"]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const name of ["django", "jinja2"]) {
        for (const n of [1, 2, 5, 300, 1500]) {
          const r = compareLanguage(unit.repeat(n), django, name);
          expect(r.ours).toBe(r.theirs);
        }
      }
    });
  }
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/django.md, "Growth").
describe("Django: tokenizing time grows linearly", () => {
  growth("django", {
    // many placeholders in one string: Prism's walk recurses once per placeholder
    "tags in one text": "{{a}}x",
    "tags holding a pipe": "{{|}}x",
    "tags holding a quote": "{{'}}x",
    "tags holding an escape": "{{'\\}}x",
    "tags holding a test": "{{is }}x",
    "openers of another kind in tags": "{{{%}}x",
    "openers never closed": "{%{{{#",
    "statement tags in quotes": '"{% a %}',
    // flagged by the growth search on a busy machine; linear at 64k and more
    "statement tags after an escaped quote": '/\\"{% if a %}',
    "attribute values with escaped spaces": "<a href=\"'\\ 'important",
    "empty statement tags before a quote": "{%%}'>-",
    "statement tags after placeholder look-alikes": "___~{% endfor %}",
    "statement tags without spaces": "{%block content%}.",
    "comment tags": "{# c #}",
    "tags whose comment-like body ends early": "{{-\t{#}#}",
    "style elements with entities": "<style>&amp;",
  });
  growth("jinja2", {
    "tags in one text": "{{a}}x",
    "tags holding a quote": "{%'%}",
  });
});
