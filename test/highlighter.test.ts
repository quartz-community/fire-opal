// createHighlighter: its functions as the module-level ones (themes by name), its languages its own
// (a grammar's includes resolve against them, as in Shiki: Markdown's fences), instances used in
// turn, and the errors.
import { beforeAll, describe, expect, it } from "vitest";
import {
  codeToHast,
  codeToHtml,
  codeToTokens,
  codeToTokensBase,
  codeToTokensWithThemes,
  createHighlighter,
  isLoaded,
  loadLanguages,
} from "../src/index";
import { loadTheme, shiki } from "../scripts/textmate/shiki";

const json: Record<string, any> = {};
beforeAll(async () => {
  for (const n of ["github-light", "github-dark", "dracula"]) json[n] = await loadTheme(n);
});

const MARKDOWN = [
  "# Title",
  "",
  "```py",
  "def f(a): return a  # c",
  "```",
  "",
  "```ts",
  "const x: number = 1;",
  "```",
  "",
].join("\n");

/** Each character's colour (lower case), per line: to compare with Shiki's tokens. */
const colours = (lines: Array<Array<{ content: string; color?: string }>>) =>
  lines.map((l) => l.flatMap((t) => Array.from(t.content, () => t.color?.toLowerCase())));

describe("a highlighter's functions", () => {
  it("are the module-level ones, its themes by name", async () => {
    const hl = await createHighlighter({
      langs: ["ts", "python"],
      themes: [json["github-light"], json["github-dark"], json["dracula"]],
    });
    await loadLanguages(["ts", "python"]);
    const code = "class A extends B { static x = `t${1}`; }\n// c\n";
    const themes = { light: "github-light", dark: "github-dark" };
    const themesJson = { light: json["github-light"], dark: json["github-dark"] };
    for (const lang of ["ts", "python", "text"]) {
      expect(hl.codeToHtml(code, { lang, themes, defaultColor: "dark" })).toBe(
        codeToHtml(code, { lang, themes: themesJson, defaultColor: "dark" }),
      );
      expect(hl.codeToHast(code, { lang, theme: "dracula" })).toEqual(
        codeToHast(code, { lang, theme: json["dracula"] }),
      );
      expect(hl.codeToTokens(code, { lang, themes })).toEqual(
        codeToTokens(code, { lang, themes: themesJson }),
      );
      expect(hl.codeToTokensBase(code, { lang, theme: "dracula" })).toEqual(
        codeToTokensBase(code, { lang, theme: json["dracula"] }),
      );
      expect(hl.codeToTokensWithThemes(code, { lang, themes })).toEqual(
        codeToTokensWithThemes(code, { lang, themes: themesJson }),
      );
    }
    // a theme as JSON too, and a mix
    expect(hl.codeToHtml(code, { lang: "ts", theme: json["dracula"] })).toBe(
      hl.codeToHtml(code, { lang: "ts", theme: "dracula" }),
    );
    expect(
      hl.codeToHtml(code, { lang: "ts", themes: { light: "github-light", dark: json["dracula"] } }),
    ).toBe(
      codeToHtml(code, { lang: "ts", themes: { light: themesJson.light, dark: json["dracula"] } }),
    );
  });

  it("load themes by function, as Shiki's (a module's default export too)", async () => {
    const hl = await createHighlighter({
      themes: [() => json["dracula"], async () => ({ default: json["github-dark"] })],
    });
    await hl.loadTheme(json["github-light"]);
    expect(hl.getLoadedThemes().sort()).toEqual(["dracula", "github-dark", "github-light"]);
    expect(hl.getTheme("dracula")).toBe(json["dracula"]);
  });
});

describe("a highlighter's languages are its own", () => {
  it("Markdown's fences: highlighted in the languages loaded, as in Shiki", async () => {
    const mdOnly = await createHighlighter({ langs: ["markdown"], themes: [json["dracula"]] });
    const mdPy = await createHighlighter({ langs: ["markdown", "py"], themes: [json["dracula"]] });
    for (const [hl, langs] of [
      [mdOnly, ["markdown"]],
      [mdPy, ["markdown", "python"]],
    ] as const) {
      const theirs = await shiki.createHighlighter({ langs, themes: ["dracula"] });
      expect(colours(hl.codeToTokensBase(MARKDOWN, { lang: "md", theme: "dracula" }))).toEqual(
        colours(theirs.codeToTokensBase(MARKDOWN, { lang: "markdown", theme: "dracula" })),
      );
      theirs.dispose();
    }
    // (and they differ: the Python fence)
    expect(mdOnly.codeToHtml(MARKDOWN, { lang: "md", theme: "dracula" })).not.toBe(
      mdPy.codeToHtml(MARKDOWN, { lang: "md", theme: "dracula" }),
    );
  });

  it("apart from the module-level functions' and each other's", async () => {
    await loadLanguages(["markdown"]);
    const before = codeToHtml(MARKDOWN, { lang: "md", theme: json["dracula"] });
    const hl = await createHighlighter({ langs: ["markdown", "python", "rust"] });
    expect(isLoaded("rust")).toBe(false);
    expect(codeToHtml(MARKDOWN, { lang: "md", theme: json["dracula"] })).toBe(before);
    // a language loaded at module level but not in the highlighter
    await loadLanguages(["go"]);
    expect(() => hl.codeToHtml("x", { lang: "go", theme: json["dracula"] })).toThrow(
      /"go" isn't loaded: await highlighter.loadLanguage\("go"\) first/,
    );
    await hl.loadLanguage("go");
    expect(hl.codeToHtml("x", { lang: "go", theme: json["dracula"] })).toBe(
      codeToHtml("x", { lang: "go", theme: json["dracula"] }),
    );
  });

  it("used in turn, each gives what it gives alone", async () => {
    const a = await createHighlighter({ langs: ["markdown"] });
    const b = await createHighlighter({ langs: ["markdown", "python", "ts"] });
    const theme = json["dracula"];
    const first = [a, b].map((hl) => hl.codeToHtml(MARKDOWN, { lang: "md", theme }));
    for (let i = 0; i < 3; i++)
      for (const [k, hl] of [a, b].entries())
        expect(hl.codeToHtml(MARKDOWN, { lang: "md", theme })).toBe(first[k]);
    const fresh = await createHighlighter({ langs: ["markdown", "python", "ts"] });
    expect(fresh.codeToHtml(MARKDOWN, { lang: "md", theme })).toBe(first[1]);
  });

  it("loaded in two instances at once", async () => {
    const [a, b] = await Promise.all([
      createHighlighter({ langs: ["php", "html"] }),
      createHighlighter({ langs: ["php"] }),
    ]);
    const code = "<?php echo '<b>'; ?>\n<p>x</p>";
    expect(a.codeToHtml(code, { lang: "php", theme: json["dracula"] })).toBe(
      b.codeToHtml(code, { lang: "php", theme: json["dracula"] }),
    );
  });

  it("getLoadedLanguages: ids (embedded ones too) and their other names", async () => {
    const hl = await createHighlighter({ langs: ["html"] });
    const names = hl.getLoadedLanguages();
    for (const n of ["html", "javascript", "js", "css", "markup"]) expect(names).toContain(n);
    expect(names).not.toContain("python");
  });
});

describe("errors", () => {
  it("a language it doesn't have, a grammar as JSON, an option it doesn't support", async () => {
    await expect(createHighlighter({ langs: ["no-such-language"] })).rejects.toThrow(
      /no language "no-such-language"/,
    );
    await expect(createHighlighter({ langs: [{ name: "x" } as any] })).rejects.toThrow(
      /a grammar given as JSON can't be loaded: compile it first \(npx fire-opal compile/,
    );
    await expect(createHighlighter({ engine: {} } as any)).rejects.toThrow(
      /createHighlighter doesn't support the option `engine`/,
    );
    // plain text is no language to load
    const hl = await createHighlighter({ langs: ["text"] });
    expect(hl.getLoadedLanguages()).toEqual([]);
  });

  it("a theme by name: one it hasn't loaded; outside a highlighter; to load", async () => {
    const hl = await createHighlighter({ langs: ["ts"], themes: [json["dracula"]] });
    expect(() => hl.codeToHtml("x", { lang: "ts", theme: "nord" })).toThrow(
      /codeToHtml: no theme "nord" in this highlighter/,
    );
    expect(() => hl.getTheme("nord")).toThrow(/no theme "nord"/);
    expect(() => codeToHtml("x", { lang: "ts", theme: "dracula" as any })).toThrow(
      /codeToHtml takes a theme's JSON, not a name \("dracula"\)/,
    );
    await expect(hl.loadTheme("nord" as any)).rejects.toThrow(/no themes of its own/);
  });

  it("disposed", async () => {
    const hl = await createHighlighter({ langs: ["ts"], themes: [json["dracula"]] });
    hl.dispose();
    expect(() => hl.codeToHtml("x", { lang: "ts", theme: "dracula" })).toThrow(/disposed/);
    expect(() => hl.getLoadedLanguages()).toThrow(/disposed/);
    await expect(hl.loadLanguage("ts")).rejects.toThrow(/disposed/);
    const dispose = (Symbol as { dispose?: symbol }).dispose;
    if (dispose) expect((hl as any)[dispose]).toBe(hl.dispose);
  });
});
