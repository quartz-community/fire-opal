import { describe, expect, it } from "vitest";
import { plantUml } from "../../src/languages/plant-uml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, rng } from "./fuzz";
import { PIECES } from "./plant-uml-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "plant-uml",
  grammar: plantUml,
  pieces: PIECES,
  files: corpus("plant-uml"),
  cases: 10000,
});

// Long runs and many lines: the text index (texts of 256 characters or more) and memoized scans
// (more than 64 steps: runs of `-` and `.`, line starts without a match) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "-".repeat(80),
  ".".repeat(80),
  "-".repeat(70) + ">",
  "<" + ".".repeat(70),
  "-".repeat(70) + "l" + "-".repeat(70) + ">",
  ".".repeat(70) + "[a]" + ".".repeat(70),
  "-[" + "a".repeat(80) + "]->",
  "\n".repeat(70),
  "\na".repeat(70),
  "\n ".repeat(70),
  "\r\n".repeat(70),
  "[\n" + "a".repeat(80),
  "\n/'" + "c".repeat(80),
  '"' + "s".repeat(80),
];

describe("PlantUML: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x9a17);
    for (let n = 0; n < 3000; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, plantUml, "plant-uml");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// Inputs where Prism's tokenizing grows quadratically and ours must stay linear (Prism's times in
// docs/languages/plant-uml.md, "Growth"): `text`'s `[^\]]*` and the block comment's
// `[\s\S]*?'\/` scan to the end of the text from every opener when nothing closes them, and the
// line-start patterns search to the end again after every rematch.
describe("PlantUML: tokenizing time grows linearly", () => {
  growth("plant-uml", {
    "text blocks, unclosed": "[\n",
    "text blocks, unclosed, with a word": "[\na",
    "text blocks, unclosed, with a quote": '[\n"',
    "quotes before unclosed text blocks": '"[\n',
    "text blocks, unclosed, with an apostrophe": "[\n'",
    "block comments, unclosed": "\n/'",
    "block comments, unclosed, with a quote": "\n/'\"",
    "delimiters in strings": '"\n@enduml\n',
    "delimiters, unclosed strings and calls": '\n@startuml\n"a bwhile\n(',
    "arrows before unclosed text blocks": "<-[\nskinparam ",
  });
});
