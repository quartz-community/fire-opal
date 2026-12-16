import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Root } from "hast";
import { toHtml } from "hast-util-to-html";
import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { tokenizerFor } from "../../src/languages";
import type { TokenStream } from "../../src/core/token";
import { fenceLanguage, markdown, markdownWrap } from "../../src/languages/markdown";
import { toHast } from "../../src/render";
import { growth } from "../growth-helper";
import { corpus } from "./corpus";
import { randomText, rng } from "./fuzz";
import { oracle, oracleHtml } from "./oracle";
import { PIECES } from "./markdown-pieces";
import { PIECES as CSS } from "./css-pieces";
import { PIECES as JS } from "./javascript-pieces";
import { PIECES as MARKUP } from "./markup-pieces";
import { PIECES as PYTHON } from "./python-pieces";
import { paritySuite } from "./suite";

paritySuite({
  prism: "markdown",
  grammar: markdown,
  pieces: PIECES,
  files: corpus("markdown"),
  cases: 10000,
});

const parse = (html: string) => unified().use(rehypeParse, { fragment: true }).parse(html);

/** Obsidian's HTML (Prism.highlight with its wrap hooks), parsed and serialized again. */
const prismHtml = (code: string, language: string) => toHtml(parse(oracleHtml(code, language)!));

/**
 * Whether a fenced block in `code` is in a language Prism highlights and we don't have (yet):
 * Obsidian highlights it, we write the plain block.
 */
function hasForeignFence(code: string): boolean {
  const Prism = oracle();
  const walk = (stream: TokenStream | string): boolean =>
    typeof stream !== "string" &&
    stream.some((t) => {
      if (typeof t === "string") return false;
      const language = markdownWrap(t)?.language;
      if (language && !tokenizerFor(language)) {
        const grammar = Prism.languages[language];
        if (grammar && typeof grammar === "object" && Object.keys(grammar).length) return true;
      }
      return walk(t.content);
    });
  return walk(tokenizerFor("markdown")!(code));
}

function ourHtml(code: string, language: string): string {
  const root: Root = {
    type: "root",
    children: toHast(tokenizerFor(language)!(code), language, { tokenTypes: false }),
  };
  return toHtml(parse(toHtml(root)));
}

// fence names we have (some by an alias, some only after the hook's `#`/`++` rewriting), and
// names Prism has no grammar for, or only a function or an empty one (written as plain text)
const FENCES: Array<[name: string, pieces: readonly string[]]> = [
  ["css", CSS],
  ["js", JS],
  ["javascript", JS],
  ["html", MARKUP],
  ["xml", MARKUP],
  ["markdown", PIECES],
  ["md", PIECES],
  ["python Copy", PYTHON],
  ["py", PYTHON],
  ["json", ['{"a": 1}', "[", "]", "null", '"s"', " ", "\n"]],
  ["c++", ["int x;", "#include <a>", "\n", " ", "//c", "a++"]],
  ["C#", ["class A {}", "var x = 1;", " ", "\n", '@"s"', "//c"]],
  ["Yaml", ["a: 1", "- b", "\n", " ", "# c", "'s'"]],
  ["nope", JS],
  ["extend", JS],
  ["plain", JS],
  ["constructor", JS],
  ["", JS],
  ["1x", JS],
];

/** Markdown with fenced blocks in languages we have (and some we don't). */
function fenced(random: () => number): string {
  let s = "";
  const n = 1 + Math.floor(random() * 3);
  for (let i = 0; i < n; i++) {
    s += randomText(random, PIECES, 4);
    const [name, pieces] = FENCES[Math.floor(random() * FENCES.length)]!;
    const body = randomText(random, [...pieces, " ", "&lt;", "&#65;", "&", "<"], 10);
    s += `\n\`\`\`${name}\n${body || "x"}\n\`\`\`\n`;
  }
  return s;
}

describe("markdown: the HTML is Obsidian's (wrap hook: fenced code highlighted)", () => {
  it("fenced code in languages we have", () => {
    const random = rng(7);
    let skipped = 0;
    for (let n = 0; n < 3000; n++) {
      const code = fenced(random);
      if (hasForeignFence(code)) {
        skipped++;
        continue;
      }
      for (const language of ["markdown", "md"]) {
        expect({ code, html: ourHtml(code, language) }).toEqual({
          code,
          html: prismHtml(code, language),
        });
      }
    }
    expect(skipped).toBeLessThan(300);
  });

  it("random markdown", () => {
    const random = rng(8);
    for (let n = 0; n < 3000; n++) {
      const code = randomText(random, PIECES, 24);
      if (hasForeignFence(code)) continue;
      expect({ code, html: ourHtml(code, "markdown") }).toEqual({
        code,
        html: prismHtml(code, "markdown"),
      });
    }
  });

  it("real files", () => {
    let skipped = 0;
    for (const file of corpus("markdown")) {
      const code = fs.readFileSync(file, "utf8");
      if (hasForeignFence(code)) {
        skipped++;
        continue;
      }
      expect({ file, html: ourHtml(code, "markdown") }).toEqual({
        file,
        html: prismHtml(code, "markdown"),
      });
    }
    if (skipped) console.log(`markdown HTML: ${skipped} files with fences in other languages`);
  });

  it("a language Prism has and we don't is written as the plain block (Obsidian highlights it)", () => {
    // one we don't have yet (languages are added over time), with a plain id
    const name = Object.keys(oracle().languages).find(
      (n) => /^[a-z]+$/.test(n) && typeof oracle().languages[n] === "object" && !tokenizerFor(n),
    );
    if (!name) return; // every language added: nothing left to differ
    const code = `\`\`\`${name}\nmain = print 1\n\`\`\``;
    expect(ourHtml(code, "markdown")).toContain(
      `<span class="token code-block language-${name}">main = print 1</span>`,
    );
  });

  it("reads the fence's language as prism-markdown.js does", () => {
    for (const name of ["c#", "C# x", "c++", "a++++", "#x", "++", "f#", "  Py-3 x", "1", "", "é"]) {
      const theirs = (/[a-z][\w-]*/i.exec(
        name.replace(/\b#/g, "sharp").replace(/\b\+\+/g, "pp"),
      ) || [""])[0]!.toLowerCase();
      expect(fenceLanguage(name), name).toBe(theirs);
    }
  });
});

describe("markdown: linear where Prism is quadratic", () => {
  growth("markdown", {
    // every U+2028 is a line start (`^` with `m`) where a table row may begin, and a row's cells
    // run to the line's `\n`: without memoized cells, each row start scanned to the end
    "U+2028 line starts": " ",
    "cells between U+2028 line starts": "|a ",
    "cells and pipes between U+2028 line starts": "a| ",
    "code spans in cells between U+2028 line starts": "``a ",
    "fences on U+2028 lines": "``` ",
  });
});

describe("markdown: one long url-reference", () => {
  // a url-reference whose destination is full of `(`: its inside's `string` (`(?:"…"|'…'|\(…\))$`)
  // tried a body scan from every `(` to the end (Prism does: 1.6 s at 32k). One long token, not a
  // repeated unit, so `growth()` can't build it.
  const run = tokenizerFor("markdown")!;
  const cpu = (f: () => unknown) => {
    const s = process.cpuUsage();
    f();
    const d = process.cpuUsage(s);
    return (d.user + d.system) / 1000;
  };
  for (const [name, make] of [
    ["no title", (n: number) => "[a]: " + "(".repeat(n)],
    ["a title", (n: number) => "[a]: " + "(".repeat(n) + ' "t"'],
    ["an escaped close", (n: number) => "[a]: " + "(".repeat(n) + "\\)"],
  ] as const) {
    it(`grows linearly: openers, then ${name}`, () => {
      const small = make(16_000);
      const large = make(64_000);
      run(small);
      let a = Infinity;
      let b = Infinity;
      for (let i = 0; i < 5; i++) {
        a = Math.min(
          a,
          cpu(() => run(small)),
        );
        b = Math.min(
          b,
          cpu(() => run(large)),
        );
      }
      expect(b / Math.max(a, 2), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    }, 120_000);
  }
});
