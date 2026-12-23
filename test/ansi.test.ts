// codeToANSI against @shikijs/cli's: byte for byte from the same tokens (its own tokensToANSI, run
// on Fire Opal's tokens through a highlighter-shaped object), at every colour level and in every
// Shiki theme; and the same characters in the same styles as its codeToANSI from Shiki's own
// tokens (Shiki's can be finer, so the bytes can differ where the terminal shows no difference).
import fs from "node:fs";
import { codeToANSIFromHighlighter } from "@shikijs/cli/core";
import { beforeAll, describe, expect, it } from "vitest";
import { codeToANSI, codeToTokensBase, createHighlighter, loadLanguages } from "../src/index";
import { shiki } from "../scripts/textmate/shiki";
import { corpus } from "./inputs/corpus";

const LANGUAGES: Array<[string, string]> = [
  ["javascript", "javascript"],
  ["typescript", "typescript"],
  ["python", "python"],
  ["markup", "html"],
  ["markdown", "markdown"],
  ["css", "css"],
  ["rust", "rust"],
  ["bash", "bash"],
  ["php", "php"],
  ["ruby", "ruby"],
];
const LEVELS = [0, 1, 2, 3] as const;
const THEMES: string[] = Object.keys(shiki.bundledThemes);
const json: Record<string, any> = {};
let hl: any;

beforeAll(async () => {
  hl = await shiki.createHighlighter({ themes: THEMES, langs: LANGUAGES.map(([, s]) => s) });
  // each theme as Shiki normalizes it
  for (const n of THEMES) json[n] = hl.getTheme(n);
  await loadLanguages(LANGUAGES.map(([p]) => p));
});

/** @shikijs/cli's escape codes for Fire Opal's tokens of `code`. */
function theirsFromOurTokens(code: string, lang: string, theme: string, colorLevel: number) {
  const fake = {
    codeToTokensBase: (c: string) => codeToTokensBase(c, { lang, theme: json[theme] }),
    getTheme: (name: string) => hl.getTheme(name),
  };
  return codeToANSIFromHighlighter(fake as any, code, lang as any, theme as any, {
    colorLevel: colorLevel as 0 | 1 | 2 | 3,
  });
}

/**
 * What a terminal shows: each character with the escape codes in effect (the colour and the font
 * styles), per line.
 */
function shown(ansi: string): string[] {
  const out: string[] = [];
  let line: string[] = [];
  const state: Record<string, string> = {};
  const re = /\x1b\[([\d;]*)m|\n|[^\x1b\n]/gu;
  for (const m of ansi.matchAll(re)) {
    if (m[0] === "\n") {
      out.push(line.join(""));
      line = [];
    } else if (m[1] !== undefined) {
      const p = m[1];
      if (p === "39") delete state.fg;
      else if (/^(3[0-7]|9[0-7]|38;.*)$/.test(p)) state.fg = p;
      else if (/^[1349]$/.test(p)) state["s" + p] = "1";
      else if (p === "22") delete state.s1;
      else if (p === "23") delete state.s3;
      else if (p === "24") delete state.s4;
      else if (p === "29") delete state.s9;
      else throw new Error(`unexpected escape code ${JSON.stringify(m[0])}`);
    } else line.push(`${m[0]}[${Object.entries(state).sort().join(",")}]`);
  }
  if (line.length) out.push(line.join(""));
  return out;
}

describe("against @shikijs/cli", () => {
  for (const [prism, lang] of LANGUAGES)
    it(`${lang}: byte for byte from the same tokens; what's shown from Shiki's`, async () => {
      const files = corpus(prism).slice(0, 6);
      const codes = [
        ...files.map((f) => fs.readFileSync(f, "utf8")),
        "a = 1\r\n\r\n\tb = 'x' // c\n# d\n",
        "",
      ];
      for (const [i, code] of codes.entries()) {
        // every theme on the first file and the small pieces, four themes on the rest
        const themes =
          i === 0 || i >= files.length
            ? THEMES
            : ["github-dark", "github-light", "vitesse-dark", "dracula"];
        for (const theme of themes)
          for (const colorLevel of LEVELS) {
            const mine = codeToANSI(code, prism, json[theme], { colorLevel });
            expect(mine, `${theme} ${colorLevel}`).toBe(
              theirsFromOurTokens(code, prism, theme, colorLevel),
            );
            if (theme === "github-dark" || theme === "vitesse-light" || colorLevel === 3) {
              const theirs = codeToANSIFromHighlighter(hl, code, lang, theme, { colorLevel });
              expect(shown(mine), `${files[i] ?? "piece"} ${theme} ${colorLevel}`).toEqual(
                shown(theirs),
              );
            }
          }
      }
    });
});

describe("codeToANSI", () => {
  const theme = {
    name: "styles",
    type: "light",
    fg: "#333",
    bg: "#fff",
    settings: [
      { settings: { foreground: "#333", background: "#fff" } },
      { scope: "keyword", settings: { foreground: "#0000ff80", fontStyle: "bold italic" } },
      {
        scope: "string",
        settings: { foreground: "#a31515", fontStyle: "underline strikethrough" },
      },
      { scope: "comment", settings: { foreground: "#80808080", fontStyle: "italic" } },
      { scope: "constant.numeric", settings: { foreground: "#09885a" } },
    ],
  };
  const code = "const a = 'x' // c\nlet b = 0.5\n";

  it("font styles, alpha over white for a light theme, 3-digit colours", () => {
    for (const colorLevel of LEVELS) {
      const fake = {
        codeToTokensBase: (c: string) => codeToTokensBase(c, { lang: "ts", theme }),
        getTheme: () => ({ ...theme, fg: "#333" }),
      };
      expect(codeToANSI(code, "ts", theme, { colorLevel })).toBe(
        codeToANSIFromHighlighter(fake as any, code, "ts" as any, "styles" as any, {
          colorLevel,
        }),
      );
    }
    expect(codeToANSI(code, "ts", theme)).toContain("\x1b[3m\x1b[1m\x1b[38;2;");
    // (the last line, empty, ends in \n too, as in Shiki's)
    expect(codeToANSI(code, "ts", theme, { colorLevel: 0 })).toBe(code + "\n");
  });

  it("plain text: the theme's foreground; every line ends in \\n", () => {
    const t = json["github-dark"];
    expect(codeToANSI("a\r\nb", "text", t)).toBe(
      "\x1b[38;2;225;228;232ma\x1b[39m\n\x1b[38;2;225;228;232mb\x1b[39m\n",
    );
    expect(codeToANSI("", "ts", t)).toBe("\n");
  });

  it("an escape code in the code is kept as its own text", () => {
    const t = json["github-dark"];
    const mine = codeToANSI("x\x1b[39my", "text", t);
    expect(mine).toBe(theirsFromOurTokens("x\x1b[39my", "text", "github-dark", 3));
  });

  it("in a highlighter, by the theme's name", async () => {
    const h = await createHighlighter({ langs: ["ts"], themes: [json["nord"]] });
    expect(h.codeToANSI(code, "ts", "nord")).toBe(codeToANSI(code, "ts", json["nord"]));
    expect(h.codeToANSI(code, "ts", "nord", { colorLevel: 2 })).toBe(
      codeToANSI(code, "ts", json["nord"], { colorLevel: 2 }),
    );
    h.dispose();
  });

  it("errors", () => {
    const t = json["github-dark"];
    expect(() => codeToANSI(code, "nope", t)).toThrow('no language "nope"');
    expect(() => codeToANSI(code, "ts", "github-dark" as any)).toThrow(
      "codeToANSI takes a theme's JSON",
    );
    expect(() => codeToANSI(code, "ts", undefined as any)).toThrow("codeToANSI needs a theme");
    expect(() => codeToANSI(code, "ts", t, { colorLevel: 4 as any })).toThrow(
      "colorLevel is 0, 1, 2 or 3, not 4",
    );
    expect(() => codeToANSI(code, "ts", t, { color: 1 } as any)).toThrow(
      "codeToANSI doesn't support the option `color`",
    );
  });
});
