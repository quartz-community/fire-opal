// codeToTokensBase, codeToTokensWithThemes and codeToTokens against Shiki's, on real files: the
// lines, every character's style (colours compared in lower case: Shiki's tokens spell them in
// upper case), every token boundary of ours one of Shiki's, offsets, scopes (`includeExplanation`),
// and the result's colours. Plain text exactly as Shiki's; the errors.
import fs from "node:fs";
import { beforeAll, describe, expect, it } from "vitest";
import {
  codeToTokens,
  codeToTokensBase,
  codeToTokensWithThemes,
  loadLanguages,
  type TokenBase,
} from "../src/index";
import { loadTheme, shiki } from "../scripts/textmate/shiki";
import { corpus } from "./inputs/corpus";

/** Prism's id (the corpus), Shiki's name: Fire Opal knows both. */
const LANGUAGES: Array<[string, string]> = [
  ["javascript", "javascript"],
  ["typescript", "typescript"],
  ["python", "python"],
  ["markup", "html"],
  ["markdown", "markdown"],
  ["css", "css"],
  ["json", "json"],
  ["rust", "rust"],
  ["go", "go"],
  ["bash", "bash"],
  ["yaml", "yaml"],
  ["php", "php"],
  ["cpp", "cpp"],
  ["java", "java"],
  ["ruby", "ruby"],
];
const FILES = 12;
const THEMES = ["github-light", "github-dark", "dracula", "one-light"];
const json: Record<string, any> = {};
let hl: any;

beforeAll(async () => {
  for (const n of THEMES) json[n] = await loadTheme(n);
  hl = await shiki.createHighlighter({ themes: THEMES, langs: LANGUAGES.map(([, s]) => s) });
  await loadLanguages(LANGUAGES.map(([p]) => p));
});

/** A colour as Fire Opal writes it: lower case, `#rrggbbff` as `#rrggbb`. */
const colour = (c: unknown) => {
  if (typeof c !== "string") return c;
  const l = c.toLowerCase();
  return /^#[0-9a-f]{8}$/.test(l) && l.endsWith("ff") ? l.slice(0, 7) : l;
};
/** Every colour in a style string or object, as `colour`. */
const colours = (s: unknown): unknown =>
  typeof s === "string"
    ? s.replace(/#[0-9a-fA-F]{3,8}\b/g, (c) => colour(c) as string)
    : s && typeof s === "object"
      ? Object.fromEntries(Object.entries(s).map(([k, v]) => [k, colours(v)]))
      : s;

/** Per line: each character's value of `f` (for its token). */
function perChar<T extends TokenBase>(lines: T[][], f: (t: T) => unknown): unknown[][] {
  return lines.map((line) => line.flatMap((t) => Array.from(t.content, () => f(t))));
}
const texts = (lines: TokenBase[][]) => lines.map((l) => l.map((t) => t.content).join(""));
/** Every token's start offset. */
const starts = (lines: TokenBase[][]) => lines.flatMap((l) => l.map((t) => t.offset));
/**
 * The scope pieces per line, [content, scopes], neighbours with the same scopes joined (Fire Opal's
 * engine joins them; vscode-textmate can leave them apart: `[` and `]` of an empty array).
 */
const pieces = (lines: TokenBase[][]) =>
  lines.map((l) => {
    const out: string[][] = [];
    for (const t of l)
      for (const e of t.explanation ?? []) {
        const scopes = e.scopes.map((s) => s.scopeName).join(" ");
        const last = out[out.length - 1];
        if (last && last[1] === scopes) last[0] += e.content;
        else out.push([e.content, scopes]);
      }
    return out;
  });

/** Ours against Shiki's: lines, text, a style per character, boundaries and offsets. */
function same<T extends TokenBase>(mine: T[][], theirs: T[][], style: (t: T) => unknown) {
  expect(texts(mine)).toEqual(texts(theirs));
  expect(perChar(mine, style)).toEqual(perChar(theirs, style));
  // every token of ours starts where one of Shiki's does (Shiki's can be finer: a token type or
  // language that changes without a style change)
  const theirStarts = new Set(starts(theirs));
  for (const s of starts(mine)) expect(theirStarts.has(s), `a token at ${s}`).toBe(true);
  // the offsets are the code's: each token's text is the code's at its offset
  for (const line of mine) {
    for (let i = 1; i < line.length; i++)
      expect(line[i]!.offset).toBe(line[i - 1]!.offset + line[i - 1]!.content.length);
  }
}

describe("against Shiki on real files", () => {
  for (const [prism, lang] of LANGUAGES)
    it(`${lang}: codeToTokensBase, codeToTokensWithThemes, codeToTokens`, () => {
      const files = corpus(prism).slice(0, FILES);
      for (const file of [...files, null]) {
        // (and a piece with \r\n line ends, empty lines and a last line without a line end)
        const code = file ? fs.readFileSync(file, "utf8") : "a = 1\r\n\r\n\tb = 'x' // c\n# d\n";
        const where = file ?? "crlf";

        const base = codeToTokensBase(code, {
          lang: prism,
          theme: json["dracula"],
          includeExplanation: "scopeName",
        });
        const baseTheirs = hl.codeToTokensBase(code, {
          lang,
          theme: "dracula",
          includeExplanation: "scopeName",
          tokenizeTimeLimit: 0,
        });
        same(base, baseTheirs, (t) => [colour(t.color), t.fontStyle]);
        expect(pieces(base), where).toEqual(pieces(baseTheirs));
        for (const line of base)
          for (const t of line)
            expect(code.slice(t.offset, t.offset + t.content.length)).toBe(t.content);

        const themes = { light: "github-light", dark: "github-dark" };
        const ourThemes = { light: json["github-light"], dark: json["github-dark"] };
        const variants = codeToTokensWithThemes(code, { lang: prism, themes: ourThemes });
        const variantsTheirs = hl.codeToTokensWithThemes(code, {
          lang,
          themes,
          tokenizeTimeLimit: 0,
        });
        same(variants, variantsTheirs, (t) => colours(t.variants));

        for (const defaultColor of [undefined, "dark", false, "light-dark()"] as const) {
          const mine = codeToTokens(code, { lang: prism, themes: ourThemes, defaultColor });
          const theirs = hl.codeToTokens(code, {
            lang,
            themes,
            defaultColor,
            tokenizeTimeLimit: 0,
          });
          same(mine.tokens, theirs.tokens, (t) => colours(t.htmlStyle));
          expect(colours({ ...mine, tokens: 0 })).toEqual(
            colours({ ...theirs, tokens: 0, grammarState: undefined }),
          );
        }
        const one = codeToTokens(code, { lang: prism, theme: json["one-light"] });
        const oneTheirs = hl.codeToTokens(code, { lang, theme: "one-light", tokenizeTimeLimit: 0 });
        same(one.tokens, oneTheirs.tokens, (t) => [colour(t.color), t.fontStyle]);
        expect(colours({ ...one, tokens: 0 })).toEqual(
          colours({ ...oneTheirs, tokens: 0, grammarState: undefined }),
        );
      }
    });
});

describe("plain text, exactly as Shiki's", () => {
  const code = "a <b>\r\n\n  c\n";
  for (const lang of ["text", "txt", "plaintext", "plain", undefined])
    it(`lang ${lang}`, () => {
      const themes = { light: "github-light", dark: "github-dark" };
      const ourThemes = { light: json["github-light"], dark: json["github-dark"] };
      expect(codeToTokensBase(code, { lang, theme: json["dracula"] })).toEqual(
        hl.codeToTokensBase(code, { lang, theme: "dracula" }),
      );
      expect(codeToTokensWithThemes(code, { lang, themes: ourThemes })).toEqual(
        hl.codeToTokensWithThemes(code, { lang, themes }),
      );
      expect(codeToTokens(code, { lang, themes: ourThemes }).tokens).toEqual(
        hl.codeToTokens(code, { lang, themes }).tokens,
      );
      expect(codeToTokens(code, { lang, theme: json["dracula"] }).tokens).toEqual(
        hl.codeToTokens(code, { lang, theme: "dracula" }).tokens,
      );
    });

  it("empty code: one line", () => {
    expect(codeToTokensBase("", { lang: "ts", theme: json["dracula"] })).toEqual([[]]);
    expect(codeToTokensBase("", { theme: json["dracula"] })).toEqual([
      [{ content: "", offset: 0 }],
    ]);
  });
});

describe("a theme's colorReplacements, as Shiki applies them", () => {
  it("to token colours and the editor colours, looked up in lower case", async () => {
    const theme = {
      name: "replaced",
      type: "dark",
      fg: "#AABBCC",
      bg: "#112233",
      colorReplacements: { "#aabbcc": "var(--fg)", "#ff0000": "inherit", "#00ff00": "#123456" },
      settings: [
        { settings: { foreground: "#AABBCC", background: "#112233" } },
        { scope: "keyword", settings: { foreground: "#FF0000" } },
        { scope: "string", settings: { foreground: "#00ff00" } },
        { scope: "constant.numeric", settings: { foreground: "#0000ff" } },
      ],
    };
    const code = "if (a) return 'x' + 1;";
    const shikiHl = await shiki.createHighlighter({ themes: [theme], langs: ["typescript"] });
    // (the theme itself, not its name: Shiki replaces the editor colours only then)
    const theirs = shikiHl.codeToTokens(code, { lang: "typescript", theme });
    const mine = codeToTokens(code, { lang: "ts", theme });
    same(mine.tokens, theirs.tokens, (t) => [colour(t.color), t.fontStyle]);
    expect([mine.fg, mine.bg]).toEqual([theirs.fg, colour(theirs.bg)]);
    expect(mine.tokens.flat().map((t) => t.color)).toEqual(
      expect.arrayContaining(["inherit", "#123456", "#0000ff", "var(--fg)"]),
    );
    shikiHl.dispose();
  });
});

describe("errors", () => {
  const theme = json;
  it("a language Fire Opal doesn't have, or hasn't loaded", () => {
    expect(() => codeToTokens("x", { lang: "no-such-language", theme: theme["dracula"] })).toThrow(
      /no language "no-such-language"/,
    );
    expect(() => codeToTokensBase("x", { lang: "cobol", theme: theme["dracula"] })).toThrow(
      /isn't loaded/,
    );
  });

  it("an option it doesn't support, naming it", () => {
    const t = theme["dracula"];
    expect(() => codeToTokens("x", { lang: "ts", theme: t, grammarState: {} } as any)).toThrow(
      /codeToTokens doesn't support the option `grammarState`/,
    );
    expect(() =>
      codeToTokensBase("x", { lang: "ts", theme: t, tokenizeMaxLineLength: 10 } as any),
    ).toThrow(/codeToTokensBase doesn't support the option `tokenizeMaxLineLength`/);
    // codeToTokensBase and codeToTokensWithThemes don't take the other's themes, nor CSS options
    expect(() =>
      codeToTokensWithThemes("x", { lang: "ts", themes: { a: t }, defaultColor: "a" } as any),
    ).toThrow(/doesn't support the option `defaultColor`/);
    for (const e of [true, "tokenType"])
      expect(() =>
        codeToTokens("x", { lang: "ts", theme: t, includeExplanation: e } as any),
      ).toThrow(/includeExplanation: "scopeName"` only/);
  });

  it("no theme", () => {
    expect(() => codeToTokens("x", { lang: "ts" })).toThrow(/codeToTokens needs a `theme`/);
    expect(() => codeToTokensWithThemes("x", { lang: "ts", themes: {} })).toThrow(
      /codeToTokensWithThemes needs `themes`/,
    );
  });
});
