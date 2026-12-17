import { describe, expect, it } from "vitest";
import { ftl, ftlTags } from "../../src/languages/ftl";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { compareLanguage, mutateSpaces, randomText, rng } from "./fuzz";
import { PIECES } from "./ftl-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "ftl",
  grammar: ftl,
  pieces: PIECES,
  files: corpus("ftl"),
  cases: 10000,
});

// prism-ftl.js's placeholder pattern, as the hook builds it (FTL_EXPR nested four levels deep)
let FTL_EXPR =
  /[^<()"']|\((?:<expr>)*\)|<(?!#--)|<#--(?:[^-]|-(?!->))*-->|"(?:[^\\"]|\\.)*"|'(?:[^\\']|\\.)*'/
    .source;
for (let i = 0; i < 2; i++) FTL_EXPR = FTL_EXPR.replace(/<expr>/g, () => FTL_EXPR);
FTL_EXPR = FTL_EXPR.replace(/<expr>/g, /[^\s\S]/.source);
const FTL_PATTERN = RegExp(
  /<#--[\s\S]*?-->|<\/?[#@][a-zA-Z](?:<expr>)*?>|\$\{(?:<expr>)*?\}/.source.replace(
    /<expr>/g,
    () => FTL_EXPR,
  ),
  "gi",
);

describe("FTL: the placeholder pattern", () => {
  it("finds what prism-ftl.js's pattern finds, match after match", () => {
    const random = rng(0x5f);
    for (let n = 0; n < 20000; n++) {
      const raw = randomText(random, PIECES, 24);
      const text = random() < 0.2 ? mutateSpaces(random, raw) : raw;
      const theirs: Array<[number, number]> = [];
      FTL_PATTERN.lastIndex = 0;
      for (let m = FTL_PATTERN.exec(text); m; m = FTL_PATTERN.exec(text)) {
        theirs.push([m.index, m[0].length]);
        if (!m[0].length) FTL_PATTERN.lastIndex++;
      }
      const find = ftlTags();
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

// Long tags, strings and expressions: the text index (texts of 256 characters or more) and
// memoized scans (more than 64 steps) only exist on long texts.
const LONG_PIECES = [
  ...PIECES,
  "${" + "a ".repeat(70) + "}",
  "<#if " + "a ".repeat(70) + ">",
  "<#if " + '"' + "a".repeat(80),
  "${" + "(".repeat(3) + "a".repeat(70),
  "${(" + "a ".repeat(40) + ")}",
  "<#if ((" + "x ".repeat(40) + "))>",
  '"' + "a ".repeat(40) + '"',
  "'" + "\\'".repeat(40) + "'",
  '"' + "${a}".repeat(20) + '"',
  '"${' + "b ".repeat(40) + '}"',
  '"${"' + "c".repeat(70) + '"}"',
  "r'" + "x".repeat(70) + "'",
  "<#-- " + "c".repeat(80),
  "${<#-- " + "c ".repeat(40) + "-->}",
  "${" + "${".repeat(40),
  "\\".repeat(70) + "${a}",
  // one long parenthesis body scanned from two tag starts at different levels (memo per level)
  "${((${(" + "a".repeat(100) + "(()))}",
  '"${((${(' + "a".repeat(100) + '(()))}"',
];

describe("FTL: tokens are Obsidian's on long random input", () => {
  it("texts of 256 characters and more", () => {
    const random = rng(0x46);
    for (let n = 0; n < 1500; n++) {
      let text = "";
      const pieces = 8 + Math.floor(random() * 40);
      for (let i = 0; i < pieces || text.length < 256; i++)
        text += LONG_PIECES[Math.floor(random() * LONG_PIECES.length)];
      if (random() < 0.3) text = mutateSpaces(random, text);
      const r = compareLanguage(text, ftl, "ftl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    }
  }, 120_000);
});

// A long parenthesis body (memoized after 64 steps) is first scanned at a deep level from an earlier
// tag start, where `(())` is too deep, then at a shallower level from a later start, where it fits:
// each level keeps its own memo.
describe("FTL: parenthesis scans of one body at different levels", () => {
  const a = "a".repeat(100);
  for (const text of [
    "${((${(" + a + "(()))}",
    "<#if ((<#if (" + a + "(()))>",
    '<#a "${((${(' + a + '(()))}"}">',
  ])
    it(text.replace(a, "a×100"), () => {
      const r = compareLanguage(text, ftl, "ftl");
      if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
    });
});

// Inputs where Prism's tokenizing (with its hooks) grows quadratically and ours must stay linear
// (Prism's times in docs/languages/ftl.md, "Growth").
describe("FTL: tokenizing time grows linearly", () => {
  growth("ftl", {
    // the placeholder pattern: a tag that never closes scanned to the end from every start
    "unclosed interpolations": "${",
    "unclosed directives": "<#a ",
    "unclosed strings in directives": '<#a "',
    "unclosed comments in interpolations": "${<#--",
    "unclosed interpolations in strings": '${"${',
    "interpolations opening strings": '-${"',
    "strings with an interpolation in directives": '<#a "${"',
    "parentheses in directives": "<#a (",
    "comments and strings in directives": '<#a <#-- "',
    "raw strings in directives": 'r"${',
    // many tags in one markup string: the hook's walk recurses once per tag
    directives: "<#macro greet name>",
    "interpolations between markup": "<p>${f (x)}",
    "directives with parentheses between text": "<#if (a > b)>gte",
    "interpolations then unclosed comments": '${(a)}"${<#--}',
  });
});

// Known quadratic (docs/languages/ftl.md, "Growth"): inside one tag, the raw and the interpolating
// string patterns (both greedy) swallow each other's tokens, a rematch cascade in Prism's
// algorithm itself. The engine runs the cascade too; its tokens have to be Prism's.
describe("FTL: rematch cascades between raw and interpolating strings in one tag", () => {
  for (const unit of [`r'"`, `r"'`, `r'"r"'`])
    it(`\${ + ${unit} repeated + }`, () => {
      for (const k of [300, 301, 302]) {
        const text = "${" + unit.repeat(k) + "}";
        const r = compareLanguage(text, ftl, "ftl");
        if (!r.same) expect({ text, tokens: r.ours }).toEqual({ text, tokens: r.theirs });
      }
    });
});
