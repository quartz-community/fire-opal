// codeToHtml: the string hast-util-to-html writes for codeToHast's tree, byte for byte, on real
// files and on text and theme names that need escaping; the language class as the rehype plugin
// writes it; the errors.
import fs from "node:fs";
import { toHtml } from "hast-util-to-html";
import { beforeAll, describe, expect, it } from "vitest";
import { codeToHast, codeToHtml, loadLanguages, scopeTokenizerFor } from "../src/index";
import { hastRenderer } from "../src/hast";
import { htmlRenderer } from "../src/html";
import { themeStyles } from "../src/style";
import { loadTheme } from "../scripts/textmate/shiki";
import { corpus } from "./inputs/corpus";

const LANGUAGES = [
  "javascript",
  "typescript",
  "python",
  "markup",
  "markdown",
  "css",
  "json",
  "rust",
  "go",
  "bash",
  "yaml",
  "php",
  "cpp",
  "java",
  "ruby",
];
const FILES = 12;
const json: Record<string, any> = {};

beforeAll(async () => {
  for (const n of ["github-light", "github-dark", "dracula", "one-light", "nord"])
    json[n] = await loadTheme(n);
  await loadLanguages(LANGUAGES);
});

const configs = (): Array<[string, Record<string, unknown>]> => [
  ["one theme", { theme: json["dracula"] }],
  ["two themes", { themes: { light: json["github-light"], dark: json["github-dark"] } }],
  [
    "dark default",
    { themes: { light: json["one-light"], dark: json["dracula"] }, defaultColor: "dark" },
  ],
  [
    "no default",
    { themes: { light: json["one-light"], dark: json["dracula"] }, defaultColor: false },
  ],
  [
    "light-dark()",
    { themes: { light: json["github-light"], dark: json["nord"] }, defaultColor: "light-dark()" },
  ],
  [
    "three themes, another prefix",
    {
      themes: { light: json["one-light"], dark: json["dracula"], dim: json["nord"] },
      cssVariablePrefix: "--x-",
    },
  ],
];

describe("codeToHtml is toHtml(codeToHast)", () => {
  for (const lang of LANGUAGES)
    it(`${lang}, on real files`, () => {
      const files = corpus(lang).slice(0, FILES);
      for (const file of [...files, null]) {
        const code = file ? fs.readFileSync(file, "utf8") : "a = '<b>' & \"c\"\r\n\r\n\t`d`\n";
        for (const [label, options] of configs())
          expect(codeToHtml(code, { lang, ...options }), `${file ?? "crlf"}, ${label}`).toBe(
            toHtml(codeToHast(code, { lang, ...options })),
          );
      }
    });

  it("plain text, and characters to escape in the text and the attributes", () => {
    const code = "a <b> & c \"d\" 'e' `f` \0 g\r\n\n  &amp; <!-- x -->\n";
    const named = (name: string) => ({ ...json["nord"], name });
    for (const options of [
      ...configs().map(([, o]) => o),
      { theme: named(`a "b" & 'c' \`d\``) },
      { themes: { light: named("x<y>"), dark: named("p&q") }, cssVariablePrefix: '--"' },
    ])
      for (const lang of [undefined, "text", "markup", "javascript"])
        expect(codeToHtml(code, { lang, ...options })).toBe(
          toHtml(codeToHast(code, { lang, ...options })),
        );
  });

  it("empty code", () => {
    for (const lang of [undefined, "typescript"])
      expect(codeToHtml("", { lang, theme: json["nord"] })).toBe(
        toHtml(codeToHast("", { lang, theme: json["nord"] })),
      );
  });

  it("the language class, as the rehype plugin writes it", () => {
    const styles = themeStyles(configs()[1]![1], "test");
    const code = "let a = 1;\n";
    const ts = scopeTokenizerFor("typescript");
    for (const [tokenize, languageClass] of [
      [ts, "typescript"],
      [ts, undefined],
      [undefined, 'a&"b'],
    ] as const)
      expect(htmlRenderer(styles)(code, tokenize, languageClass)).toBe(
        toHtml(hastRenderer(styles)(code, tokenize, languageClass)),
      );
  });
});

describe("errors, as codeToHast", () => {
  it("a language it doesn't have, or hasn't loaded", () => {
    expect(() => codeToHtml("x", { lang: "no-such-language", theme: json["nord"] })).toThrow(
      /no language "no-such-language"/,
    );
    expect(() => codeToHtml("x", { lang: "cobol", theme: json["nord"] })).toThrow(/isn't loaded/);
  });

  it("an option it doesn't support, naming it", () => {
    for (const option of ["transformers", "decorations", "addLanguageClass", "structure"])
      expect(() =>
        codeToHtml("x", { lang: "ts", theme: json["nord"], [option]: true } as any),
      ).toThrow(new RegExp("codeToHtml doesn't support the option `" + option + "`"));
  });

  it("no theme", () => {
    expect(() => codeToHtml("x", { lang: "ts" })).toThrow(/codeToHtml needs a `theme` or `themes`/);
  });
});
