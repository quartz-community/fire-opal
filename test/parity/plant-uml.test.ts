import { describe, expect, it } from "vitest";
import { plantUml } from "../../src/languages/plant-uml";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, prismPatterns, rng } from "./fuzz";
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

// keyword[0]'s alternatives, read from Prism's own regex (so a word missing from ours, or a typo,
// shows up too), each at a line start with every kind of edge after it: the fuzz pieces and the
// corpus have only some of the 100-odd words at a line start.
describe("PlantUML: every keyword[0] alternative, against Prism", () => {
  /** The words a regex of literals, `(?:…|…)`, `[…]`, `?`, `\s+` and `\/` matches (`\s+` as one space). */
  function expand(source: string): string[] {
    let i = 0;
    const alternation = (): string[] => {
      const out: string[] = [];
      for (;;) {
        out.push(...sequence());
        if (source[i] !== "|") return out;
        i++;
      }
    };
    const sequence = (): string[] => {
      let words = [""];
      while (i < source.length && source[i] !== "|" && source[i] !== ")") {
        let atom: string[];
        if (source.startsWith("(?:", i)) {
          i += 3;
          atom = alternation();
          i++; // ")"
        } else if (source[i] === "[") {
          const close = source.indexOf("]", i);
          atom = [...source.slice(i + 1, close)];
          i = close + 1;
        } else if (source.startsWith("\\s+", i)) {
          atom = [" "];
          i += 3;
        } else if (source[i] === "\\") {
          atom = [source[i + 1]!];
          i += 2;
        } else atom = [source[i++]!];
        if (source[i] === "?") {
          atom = [...atom, ""];
          i++;
        }
        words = words.flatMap((w) => atom.map((a) => w + a));
      }
      return words;
    };
    return alternation();
  }

  const source = prismPatterns("plant-uml", "keyword")[0]!.pattern!.source;
  const prefix = "^([ \\t]*)(?:";
  const suffix = ")(?=\\s|$)";
  it("Prism's regex has the shape this test reads", () => {
    expect(source.startsWith(prefix) && source.endsWith(suffix)).toBe(true);
  });
  const words = expand(source.slice(prefix.length, -suffix.length));

  it("every alternative, with every edge", () => {
    expect(words.length).toBeGreaterThan(100);
    expect(words).toContain("end merge");
    expect(words).toContain("split again");
    expect(words).toContain("usecase/");
    const edges = [
      "",
      " ",
      " x",
      "\n",
      "\r\n",
      "\t",
      "\u00a0",
      "\u2028",
      "\v",
      "x",
      "_",
      "-",
      "/",
      "(",
    ];
    for (const w of words) {
      const forms = [w, w.replace(/ /g, "\n"), w.replace(/ /g, " \t ")];
      for (const form of forms) {
        for (const lead of ["", "\n", "\n  ", "\r\t", "a\n", "a "]) {
          for (const edge of edges) {
            const text = lead + form + edge;
            const r = compareLanguage(text, plantUml, "plant-uml");
            if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
          }
        }
      }
    }
  });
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
    "strings across preprocessor lines and unclosed block comments": "\"\n!\n/'",
    "strings across line comments": '"\n\'x"',
    "strings across unclosed text blocks": '"\n[\n',
    "line comments before unclosed text blocks": "\n'-[\n",
  });
});
