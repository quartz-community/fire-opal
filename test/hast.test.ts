// codeToHast: the rehype plugin's markup for one piece of code, Shiki's `codeToHast` where it shows,
// plain text, and the errors (a language it doesn't have or hasn't loaded, an option it doesn't
// support).
import type { Element, Root } from "hast";
import { beforeAll, describe, expect, it } from "vitest";
import { codeToHast, type CodeToHastOptions, loadLanguages, rehypeFireOpal } from "../src/index";
import { loadTheme, shiki } from "../scripts/textmate/shiki";
import { norm, styleMap, styles, text } from "./inputs/hast-styles";

const THEMES = ["github-light", "github-dark", "dracula", "one-light", "nord"];
const json: Record<string, any> = {};

beforeAll(async () => {
  for (const n of THEMES) json[n] = await loadTheme(n);
  await loadLanguages(["ts", "python", "html"]);
});

/** Shiki's options (themes by name) as Fire Opal's (themes as JSON). */
function ours(options: Record<string, unknown>): CodeToHastOptions {
  const out: Record<string, unknown> = { ...options };
  if (typeof options.theme === "string") out.theme = json[options.theme];
  if (options.themes)
    out.themes = Object.fromEntries(
      Object.entries(options.themes).map(([k, n]) => [k, n ? json[n as string] : n]),
    );
  return out as CodeToHastOptions;
}

const CONFIGS: Array<[string, Record<string, unknown>]> = [
  ["one theme", { theme: "dracula" }],
  ["two themes", { themes: { light: "github-light", dark: "github-dark" } }],
  [
    "the dark theme as default",
    { themes: { light: "github-light", dark: "dracula" }, defaultColor: "dark" },
  ],
  ["no default colour", { themes: { light: "one-light", dark: "dracula" }, defaultColor: false }],
  [
    "light-dark()",
    { themes: { light: "github-light", dark: "dracula" }, defaultColor: "light-dark()" },
  ],
  [
    "three themes, another prefix",
    { themes: { light: "one-light", dark: "dracula", dim: "nord" }, cssVariablePrefix: "--x-" },
  ],
];

const pre = (root: Root) => root.children[0] as Element;

describe("codeToHast", () => {
  const code = "// a comment\nclass A extends B { static x = `t${1}`; }\nconst o = /re/g;";

  for (const [label, options] of CONFIGS)
    it(`${label}: the rehype plugin's <pre>`, async () => {
      const tree: Root = {
        type: "root",
        children: [
          {
            type: "element",
            tagName: "pre",
            properties: {},
            children: [
              {
                type: "element",
                tagName: "code",
                properties: { className: ["language-ts"] },
                children: [{ type: "text", value: code }],
              },
            ],
          },
        ],
      };
      await rehypeFireOpal(ours(options))(tree);
      expect(codeToHast(code, { lang: "ts", ...ours(options) })).toEqual(tree);
    });

  const samples: Array<[string, string, string]> = [
    ["typescript", "ts", code + "\r\nlet s: string = 'x';\n"],
    ["python", "python", 'def f(a: int) -> str:\n    """doc"""\n    return f"{a!r}"  # c\n'],
    [
      "html",
      "html",
      '<style>p { color: red }</style>\n<p class="x">hi &amp; bye</p>\n<script>let a = 1;</script>',
    ],
    ["text", "text", "plain <text>\n  indented\n"],
  ];
  for (const [shikiLang, lang, sample] of samples)
    for (const [label, options] of CONFIGS.slice(0, 5))
      it(`${lang}, ${label}: Shiki's <pre> style, classes, text and every character's style`, async () => {
        const names = (
          "theme" in options ? [options.theme] : Object.values(options.themes as object)
        ).filter(Boolean) as string[];
        const hl = await shiki.createHighlighter({
          themes: names,
          langs: shikiLang === "text" ? [] : [shikiLang],
        });
        const theirs = pre(
          hl.codeToHast(sample, { lang: shikiLang, ...options, tokenizeTimeLimit: 0 }),
        );
        const mine = pre(codeToHast(sample, { lang, ...ours(options) }));
        const preStyle = (e: Element) =>
          [...styleMap(e.properties.style)].map(([k, v]) => `${k}:${norm(v)}`).join(";");
        expect(preStyle(mine)).toBe(preStyle(theirs));
        expect(mine.properties.className).toEqual(String(theirs.properties.class).split(" "));
        const codeOf = (e: Element) => e.children[0] as Element;
        expect(text(codeOf(mine).children)).toBe(text(codeOf(theirs).children));
        expect(codeOf(mine).children.length).toBe(codeOf(theirs).children.length); // the lines
        expect(styles(mine)).toEqual(styles(theirs));
        hl.dispose();
      });

  it("plain text by default and for Shiki's plain-text names, any case", () => {
    const plain = codeToHast("a <b>", { theme: json["dracula"] });
    for (const lang of ["text", "TXT", "plaintext", "plain", ""])
      expect(codeToHast("a <b>", { lang, theme: json["dracula"] })).toEqual(plain);
    const code = pre(plain).children[0] as Element;
    expect(code.children).toEqual([
      {
        type: "element",
        tagName: "span",
        properties: { className: ["line"] },
        children: [{ type: "text", value: "a <b>" }],
      },
    ]);
  });

  it("throws for a language it doesn't have, and one not loaded", () => {
    expect(() => codeToHast("x", { lang: "no-such-language", theme: json["nord"] })).toThrow(
      /no language "no-such-language"/,
    );
    expect(() => codeToHast("x", { lang: "cobol", theme: json["nord"] })).toThrow(/isn't loaded/);
  });

  it("throws for an option it doesn't support, naming it; one given as undefined is no option", () => {
    const options = { lang: "ts", theme: json["nord"] };
    for (const option of ["transformers", "decorations", "mergeWhitespaces", "addLanguageClass"])
      expect(() =>
        codeToHast("x", { ...options, [option]: option === "transformers" ? [] : true } as any),
      ).toThrow(new RegExp("codeToHast doesn't support the option `" + option + "`"));
    expect(() => codeToHast("x", { ...options, transformers: undefined } as any)).not.toThrow();
  });

  it("needs a theme", () => {
    expect(() => codeToHast("x", { lang: "ts" })).toThrow(/codeToHast needs a `theme` or `themes`/);
  });
});
