// fire-opal/markdown-it against @shikijs/markdown-it: the same document but for the code blocks,
// which are compared where they show (the <pre>'s classes and colours, the <code>'s attributes, the
// text and every character's style), on Markdown files and on a document of edge cases.
import fs from "node:fs";
import type { Element, Root } from "hast";
import MarkdownIt from "markdown-it";
import { fromHighlighter as shikiFromHighlighter } from "@shikijs/markdown-it";
import rehypeParse from "rehype-parse";
import { unified } from "unified";
import { beforeAll, describe, expect, it } from "vitest";
import { createHighlighter, type Highlighter } from "../src/index";
import markdownItFireOpal, { fromHighlighter } from "../src/markdown-it";
import { loadTheme, shiki } from "../scripts/textmate/shiki";
import { corpus } from "./inputs/corpus";
import { styleMap, norm, styles, text } from "./inputs/hast-styles";

const THEMES = ["github-light", "github-dark", "dracula"];
const LANGS = ["typescript", "python", "html", "css", "json", "bash", "rust", "markdown", "yaml"];
const json: Record<string, any> = {};
let theirs: any;
let mine: Highlighter;

beforeAll(async () => {
  for (const n of THEMES) json[n] = await loadTheme(n);
  theirs = await shiki.createHighlighter({ themes: THEMES, langs: LANGS });
  mine = await createHighlighter({ langs: LANGS, themes: THEMES.map((n) => json[n]) });
});

/** A markdown-it instance. */
type Md = ReturnType<typeof MarkdownIt>;

const PRE = /<pre[\s\S]*?<\/pre>/g;
const parse = (html: string) =>
  (unified().use(rehypeParse, { fragment: true }).parse(html) as Root).children[0] as Element;

/** Ours and Shiki's renderings, the same where they show. */
function same(a: string, b: string, where: string) {
  expect(a.replace(PRE, "<pre/>"), where).toBe(b.replace(PRE, "<pre/>"));
  const pa = a.match(PRE) ?? [];
  const pb = b.match(PRE) ?? [];
  expect(pa.length, where).toBe(pb.length);
  pa.forEach((html, i) => {
    const [x, y] = [parse(html), parse(pb[i]!)];
    const preStyle = (e: Element) =>
      [...styleMap(e.properties.style)].map(([k, v]) => `${k}:${norm(v)}`).join(";");
    expect(x.properties.className, where).toEqual(y.properties.className);
    expect(preStyle(x), where).toBe(preStyle(y));
    const [cx, cy] = [x.children[0] as Element, y.children[0] as Element];
    expect(cx.properties, where).toEqual(cy.properties);
    expect(text(cx.children), where).toBe(text(cy.children));
    expect(styles(x), where).toEqual(styles(y));
  });
}

/** markdown-it with each plugin, the same options (themes by name). */
function renderers(options: Record<string, unknown>, setup?: (md: Md) => void) {
  const a = MarkdownIt();
  const b = MarkdownIt();
  setup?.(a);
  setup?.(b);
  a.use(fromHighlighter(mine, options as any));
  b.use(shikiFromHighlighter(theirs, options as any));
  return [a, b] as const;
}

const CONFIGS: Array<Record<string, unknown>> = [
  { theme: "dracula" },
  { themes: { light: "github-light", dark: "github-dark" } },
  { themes: { light: "github-light", dark: "dracula" }, defaultColor: false },
  { themes: { light: "github-light", dark: "github-dark" }, defaultColor: "light-dark()" },
];

const EDGES = [
  "# Code",
  "",
  "```ts",
  'const a: string = `<b> & "c"`;',
  "```",
  "",
  "```",
  "no language <here>",
  "```",
  "",
  "```text",
  "plain & simple",
  "```",
  "",
  '```py title="x.py" {1}',
  "def f(): return 1",
  "```",
  "",
  "~~~html",
  '<p class="x">hi</p><script>let a = 1;</script>',
  "~~~",
  "",
  "    indented code (not a fence)",
  "",
  "```md",
  "# t",
  "```ts",
  "let x",
  "```",
  "```",
  "",
  "```json",
  "",
  "```",
  "",
].join("\n");

describe("against @shikijs/markdown-it", () => {
  for (const options of CONFIGS)
    it(`edge cases, ${JSON.stringify(options)}`, () => {
      const [a, b] = renderers(options);
      same(a.render(EDGES), b.render(EDGES), "edges");
      const [c, d] = renderers({ ...options, trimEndingNewline: false });
      same(c.render(EDGES), d.render(EDGES), "edges, trimEndingNewline false");
    });

  it("a fence's attributes (markdown-it-attrs and the like) on <code>", () => {
    const attrs = (md: Md) =>
      md.core.ruler.push("attrs", (state) => {
        for (const t of state.tokens)
          if (t.type === "fence") {
            t.attrSet("id", `f-${t.map?.[0]}`);
            t.attrJoin("class", "a b");
            t.attrSet("data-x", `"&'`);
          }
      });
    const [a, b] = renderers({ theme: "dracula" }, attrs);
    same(a.render(EDGES), b.render(EDGES), "attrs");
  });

  it("defaultLanguage and fallbackLanguage", () => {
    const doc =
      "```\nlet a = 1\n```\n\n```cobol\nIDENTIFICATION DIVISION.\n```\n\n```TS\nlet b\n```\n";
    const [a, b] = renderers({
      theme: "dracula",
      defaultLanguage: "ts",
      fallbackLanguage: "python",
    });
    same(a.render(doc), b.render(doc), "default and fallback");
  });

  it("Markdown files", () => {
    const files = corpus("markdown").slice(0, 12);
    expect(files.length).toBeGreaterThan(0);
    for (const options of CONFIGS.slice(0, 2)) {
      const [a, b] = renderers({ ...options, fallbackLanguage: "text" });
      for (const file of files) {
        const source = fs.readFileSync(file, "utf8");
        same(a.render(source), b.render(source), file);
      }
    }
  });
});

describe("markdownItFireOpal", () => {
  it("loads every language by default, and takes themes as JSON", async () => {
    const md = MarkdownIt().use(await markdownItFireOpal({ theme: json["dracula"] }));
    const html = md.render("```cobol\nIDENTIFICATION DIVISION.\n```\n");
    expect(html).toMatch(/^<pre class="shiki dracula" [^>]*><code class="language-cobol">/);
    const [a] = renderers({ theme: "dracula" });
    const md2 = MarkdownIt().use(
      await markdownItFireOpal({ langs: LANGS, theme: json["dracula"] }),
    );
    expect(md2.render(EDGES)).toBe(a.render(EDGES));
  });

  it("throws, as Shiki's, for a fence in a language that isn't loaded (without fallbackLanguage)", async () => {
    const md = MarkdownIt().use(
      await markdownItFireOpal({ langs: ["ts"], theme: json["dracula"] }),
    );
    expect(() => md.render("```python\nx\n```\n")).toThrow(/"python" isn't loaded/);
    expect(() => md.render("```no-such\nx\n```\n")).toThrow(/no language "no-such"/);
    const [a] = renderers({ theme: "dracula", fallbackLanguage: "text" });
    expect(a.render("```ansi\n\u001b[31mx\n```\n")).toContain('class="language-text"');
  });

  it("throws for an option it doesn't support, naming it", async () => {
    await expect(
      markdownItFireOpal({ theme: json["dracula"], transformers: [] } as any),
    ).rejects.toThrow(/markdownItFireOpal doesn't support the option `transformers`/);
    expect(() =>
      MarkdownIt().use(
        fromHighlighter(mine, { theme: "dracula", parseMetaString: () => ({}) } as any),
      ),
    ).toThrow(/doesn't support the option `parseMetaString`/);
  });
});
