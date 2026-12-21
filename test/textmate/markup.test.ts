// The textmate mode's JSON, CSS, YAML, HTML and Markdown scopers: their scoped tokens give the
// code back whatever the input, a few constructs get the scopes Shiki's grammars give them, and
// the time they take grows linearly (nesting, long lines, unclosed constructs). Colour parity with
// Shiki itself is measured by scripts/textmate/parity.ts.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import { scopeTokenizerFor } from "../../src/index";
import { corpus } from "../parity/corpus";
import { randomText, rng } from "../parity/fuzz";
import { PIECES as CSS } from "../parity/css-pieces";
import { PIECES as JSON_ } from "../parity/json-pieces";
import { PIECES as MARKDOWN } from "../parity/markdown-pieces";
import { PIECES as MARKUP } from "../parity/markup-pieces";
import { PIECES as YAML } from "../parity/yaml-pieces";

const LANGUAGES: Array<[string, readonly string[]]> = [
  ["json", JSON_],
  ["css", CSS],
  ["yaml", YAML],
  ["markup", MARKUP],
  ["markdown", MARKDOWN],
];

describe("scoped tokens give the code back", () => {
  for (const [lang, pieces] of LANGUAGES) {
    const tokenize = scopeTokenizerFor(lang)!;
    it(`${lang}: random code`, () => {
      const random = rng(11);
      for (let k = 0; k < 2000; k++) {
        const code = randomText(random, pieces, 40);
        expect(
          tokenize(code)
            .map((t) => t.content)
            .join(""),
        ).toBe(code);
      }
    });
    it(`${lang}: real files, and their prefixes`, () => {
      for (const file of corpus(lang).slice(0, 40)) {
        const code = fs.readFileSync(file, "utf8");
        for (const cut of [code.length, Math.floor(code.length / 3), Math.floor(code.length / 7)]) {
          const part = code.slice(0, cut);
          expect(
            tokenize(part)
              .map((t) => t.content)
              .join(""),
          ).toBe(part);
        }
      }
    });
  }
});

describe("scopes", () => {
  const scopes = (lang: string, code: string) =>
    scopeTokenizerFor(lang)!(code).map((t) => [t.content, t.scopes.split(" ").slice(1).join(" ")]);
  it("json", () => {
    const s = scopes("json", '{"a": [1, true, "x\\n"]}');
    expect(s).toContainEqual([
      "a",
      "meta.structure.dictionary.json string.json support.type.property-name.json",
    ]);
    expect(s).toContainEqual([
      "1",
      "meta.structure.dictionary.json meta.structure.dictionary.value.json meta.structure.array.json constant.numeric.json",
    ]);
    expect(s).toContainEqual([
      "\\n",
      "meta.structure.dictionary.json meta.structure.dictionary.value.json meta.structure.array.json string.quoted.double.json constant.character.escape.json",
    ]);
  });
  it("css", () => {
    const s = scopes(
      "css",
      "@media (max-width: 6px) {\n  .a:hover > b { color: red !important; }\n}\n",
    );
    expect(s).toContainEqual([
      "max-width",
      "meta.at-rule.media.header.css support.type.property-name.media.css",
    ]);
    expect(s).toContainEqual([
      "a",
      "meta.at-rule.media.body.css meta.selector.css entity.other.attribute-name.class.css",
    ]);
    expect(s).toContainEqual([
      "hover",
      "meta.at-rule.media.body.css meta.selector.css entity.other.attribute-name.pseudo-class.css",
    ]);
    expect(s).toContainEqual([
      "color",
      "meta.at-rule.media.body.css meta.property-list.css meta.property-name.css support.type.property-name.css",
    ]);
    expect(s).toContainEqual([
      "red",
      "meta.at-rule.media.body.css meta.property-list.css meta.property-value.css support.constant.color.w3c-standard-color-name.css",
    ]);
  });
  it("yaml", () => {
    const s = scopes("yaml", "key: plain value # c\nn: 1.5\nlist: [a, {b: c}]\nrun: |\n  echo\n");
    expect(s).toContainEqual(["key", "string.unquoted.plain.out.yaml entity.name.tag.yaml"]);
    expect(s).toContainEqual(["plain value", "string.unquoted.plain.out.yaml"]);
    expect(s).toContainEqual(["1.5", "constant.numeric.float.yaml"]);
    expect(s).toContainEqual([
      "b",
      "meta.flow-sequence.yaml meta.flow-mapping.yaml meta.flow-pair.key.yaml string.unquoted.plain.in.yaml entity.name.tag.yaml",
    ]);
    expect(s).toContainEqual(["  echo", "string.unquoted.block.yaml"]);
  });
  it("html, with its CSS and JavaScript", () => {
    const s = scopes(
      "html",
      '<div class="a" onclick="go(1)"><style>p { color: red }</style><script>let x = 1;</script></div>',
    );
    expect(s).toContainEqual(["div", "meta.tag.structure.div.start.html entity.name.tag.html"]);
    expect(s).toContainEqual([
      "class",
      "meta.tag.structure.div.start.html meta.attribute.class.html entity.other.attribute-name.html",
    ]);
    expect(s).toContainEqual([
      "go",
      "meta.tag.structure.div.start.html meta.attribute.event-handler.click.html meta.embedded.line.js string.quoted.double.html source.js meta.function-call.js entity.name.function.js",
    ]);
    expect(s).toContainEqual([
      "color",
      "meta.embedded.block.html source.css meta.property-list.css meta.property-name.css support.type.property-name.css",
    ]);
    expect(s).toContainEqual([
      "let",
      "meta.embedded.block.html source.js meta.var.expr.js storage.type.js",
    ]);
  });
  it("markdown, with fenced code", () => {
    const s = scopes(
      "markdown",
      "# Title *em*\n\nSome **bold** [link](http://x).\n\n```py\nx = 1\n```\n```rust\nfn f() {}\n```\n",
    );
    expect(s).toContainEqual([
      "Title ",
      "markup.heading.markdown heading.1.markdown entity.name.section.markdown",
    ]);
    expect(s).toContainEqual(["bold", "meta.paragraph.markdown markup.bold.markdown"]);
    expect(s).toContainEqual([
      "http://x",
      "meta.paragraph.markdown meta.link.inline.markdown markup.underline.link.markdown",
    ]);
    expect(s).toContainEqual([
      "=",
      "markup.fenced_code.block.markdown meta.embedded.block.python keyword.operator.assignment.python",
    ]);
    // no scoper for Rust: the code is plain, its fence the grammar's unknown one
    expect(s).toContainEqual([
      "rust",
      "markup.fenced_code.block.markdown fenced_code.block.language",
    ]);
  });
});

/** CPU time (user and system) of `f`, in milliseconds. */
const cpu = (f: () => unknown) => {
  const s = process.cpuUsage();
  f();
  const d = process.cpuUsage(s);
  return (d.user + d.system) / 1000;
};

/**
 * Linear growth: `unit` repeated to n and 4n characters (n from 16k, until the smaller takes 20 ms)
 * takes under 10x the time (quadratic would be ~16x).
 */
function growth(lang: string, cases: Record<string, string>) {
  const run = scopeTokenizerFor(lang)!;
  for (const [name, unit] of Object.entries(cases)) {
    it(`${lang}: ${name}`, () => {
      // the best of three runs, so that a collection in one doesn't decide the ratio
      const time = (text: string) =>
        Math.min(
          cpu(() => run(text)),
          cpu(() => run(text)),
          cpu(() => run(text)),
        );
      let size = 16_000;
      let small = unit.repeat(Math.ceil(size / unit.length));
      run(small);
      while (time(small) < 20 && size < 1_000_000) {
        size *= 4;
        small = unit.repeat(Math.ceil(size / unit.length));
      }
      const large = unit.repeat(Math.ceil((size * 4) / unit.length));
      const a = time(small);
      const b = time(large);
      expect(b / Math.max(a, 0.5), `${a.toFixed(1)} ms -> ${b.toFixed(1)} ms`).toBeLessThan(10);
    }, 180_000);
  }
}

describe("linear time", () => {
  growth("json", { nesting: "[{", "long line": '{"a": [1, "b", null], ', unclosed: '"a\\' });
  growth("css", {
    nesting: "a{",
    "long line": ".a:hover > b, #c[d=e] { color: red; margin: calc(1px + 2%) } ",
    selectors: "span a;b} ",
    functions: "x: min(f(",
    "at-rules": "@media (a) { @supports (b) { ",
  });
  growth("yaml", {
    nesting: "[{a: ",
    "long line": "k: v w x # c ",
    blanks: "a    ",
    "block scalars": "a: |\n  b\n",
  });
  growth("markup", {
    nesting: "<div><span>",
    svg: "<svg><g><path d='x'>",
    "unclosed tags": "<a b=c ",
    attributes: 'x="1" y=2 onclick="f(1)" ',
    comments: "<!-- - <!- --!> ",
  });
  growth("markdown", {
    quotes: "> ",
    "list nesting": "- a\n  ",
    emphasis: "**a *b _c ",
    brackets: "[a [b ",
    "code spans": "`a ``b ```c ",
    strikethrough: "~~a ~~~b ",
    "angle brackets": "**x <a <http://b ",
    links: "[a](b (c) ",
    fences: "```js\nlet a = 1;\n",
  });
});
