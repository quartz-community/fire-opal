import { describe, expect, it } from "vitest";
import { liquid } from "../../src/languages/liquid";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { PIECES } from "./liquid-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "liquid",
  grammar: liquid,
  pieces: PIECES,
  files: corpus("liquid"),
  cases: 10000,
});

// Long tags, long strings and long runs of openers: the text index (texts of 256 characters or
// more) only exists on long texts.
const LONG_PIECES = [
  ...PIECES,
  "{% " + "a ".repeat(70) + "%}",
  "{{ " + '"' + "x".repeat(80) + '" }}',
  "{% comment %}" + "c ".repeat(60) + "{% endcomment %}",
  "{% raw %}" + "{{ a }}".repeat(20) + "{% endraw %}",
  "'".repeat(70),
  '"' + "a ".repeat(40),
  "{{{".repeat(30),
  "{%".repeat(40),
  "| ".repeat(40),
  ". ".repeat(40),
];

describe("Liquid: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x11d);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, liquid, "liquid");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where ours must stay linear (Prism's times in docs/languages/liquid.md, "Growth").
describe("Liquid: tokenizing time grows linearly", () => {
  growth("liquid", {
    // the tag pattern: openers without closes searched to the end each time
    "unclosed tags": "{%",
    "unclosed outputs": "{{",
    "triple opens closed by two braces": "{{{a}}",
    "comments never ended": "{% comment %}",
    // many placeholders in one string (Prism's walk recurses once per placeholder)
    "tags in one text": "{{ a }}",
    "raw sections": "{% raw %}{{ a }}{% endraw %}",
  });
});
