import { describe, expect, it } from "vitest";
import { twig } from "../../src/languages/twig";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { paritySuite } from "./suite";
import { PIECES } from "./twig-pieces";

paritySuite({
  prism: "twig",
  grammar: twig,
  pieces: PIECES,
  files: corpus("twig"),
  cases: 10000,
});

// Long string bodies and long tags: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts. The grammar runs on each tag.
const LONG_PIECES = [
  ...PIECES,
  "a".repeat(80),
  "b ".repeat(40),
  " in".repeat(30),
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
  "{%" + " x".repeat(70) + "%}",
  "{{ " + '"'.repeat(70),
  "{% '" + "a".repeat(70),
  "{#" + "c".repeat(80),
  "1".repeat(70),
  "0x" + "f".repeat(70),
];

describe("Twig: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x7419);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, twig, "twig");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);

  it("long tags tokenized on their own (strings scanned on the whole tag)", () => {
    const random = rng(0x7420);
    for (let n = 0; n < 600; n++) {
      let body = "";
      while (body.length < 300) body += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      body = body.replaceAll("{", "x").replaceAll("}", "x");
      const open = random() < 0.5 ? "{{" : "{%";
      let text = open + body + (open === "{{" ? "}}" : "%}");
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, twig, "twig");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically, and ours must stay
// linear (Prism's times in docs/languages/twig.md, "Growth").
describe("Twig: tokenizing time grows linearly", () => {
  growth("twig", {
    // many placeholders in one string: Prism's walk recurses once per placeholder
    "tags in one text": "{{a}}",
    "statements in one text": "{% a %}",
    "tags in quotes": '"{{a}}"',
    "tags after an unclosed comment": "<!--{{a}}",
    "tags holding a quote": "{{'}}",
    "tags then a quote": '{{a}}"',
    "comment opens before tags": "{#{{}}",
    // the tag pattern: an open without its close searched to the end each time
    "unclosed comment opens": "{#",
    "unclosed statement opens": "{%",
    "statement opens closed by braces": "{%}}",
    "expression opens closed by a percent": "{{%}",
  });
});

describe("Twig: many tags in one string", () => {
  for (const unit of ["{{a}}", "{{a}}x", "<b>{% if a %}</b>", "{#c#}{{b}}"]) {
    it(`${JSON.stringify(unit)} repeated: Prism's tokens`, () => {
      for (const n of [1, 2, 5, 300, 1500]) {
        const r = compareLanguage(unit.repeat(n), twig, "twig");
        expect(r.ours).toBe(r.theirs);
      }
    });
  }
});
