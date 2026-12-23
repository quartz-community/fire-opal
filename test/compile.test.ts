// Grammars of your own (src/compile/: `fire-opal compile`'s compiler): the same compilation as Fire
// Opal's own grammars, the language loaded wherever a name is (module-level, a highlighter, the
// rehype and markdown-it plugins), its includes of Fire Opal's languages, the scopes Shiki gives,
// the warnings and errors, and the engine format pinned.
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import MarkdownIt from "markdown-it";
import { describe, expect, it } from "vitest";
import { checkScopes, type ShikiModule } from "../src/compile/check";
import { compileLanguage } from "../src/compile/language";
import markdownItFireOpal from "../src/markdown-it";
import rehypeFireOpal from "../src/rehype";
import { GRAMMAR_FORMAT } from "../src/textmate/engine";
import { LOADERS } from "../src/textmate/grammars/index";
import {
  codeToHtml,
  codeToTokensBase,
  createHighlighter,
  isLoaded,
  loadLanguages,
  scopeTokenizerFor,
} from "../src/index";
import { shiki } from "../scripts/textmate/shiki";

const root = path.join(import.meta.dirname, "..");
const THEME = {
  name: "t",
  settings: [
    { settings: { foreground: "#111111", background: "#ffffff" } },
    { scope: "keyword", settings: { foreground: "#aa0000" } },
    { scope: "comment", settings: { foreground: "#00aa00" } },
  ],
};

/** A small grammar of its own: keywords, comments, and JavaScript in a fence (an include). */
const MYLANG = {
  scopeName: "source.mylang",
  name: "MyLang",
  aliases: ["ml"],
  patterns: [
    { match: "\\b(let|in)\\b", name: "keyword.control.mylang" },
    { match: "#.*$", name: "comment.line.number-sign.mylang" },
    {
      begin: "^(```)js$",
      beginCaptures: { 1: { name: "punctuation.definition.fence.mylang" } },
      end: "^```$",
      name: "meta.embedded.block.js.mylang",
      patterns: [{ include: "source.js" }],
    },
  ],
};
const CODE = "let x = 1 in x # done\n```js\nconst a = 1;\n```\n";

const compiled = async (g: unknown = MYLANG, id = "mylang") =>
  (await compileLanguage(g, { id, version: "test" })).language;

/** Each non-space character's scopes. */
function scopesOf(tokens: Array<{ content: string; scopes: string }>): string[] {
  const out: string[] = [];
  for (const t of tokens) for (const c of t.content) if (!/\s/.test(c)) out.push(t.scopes);
  return out;
}

describe("compiling", () => {
  it("gives Fire Opal's own grammars the rules and regexes their generated modules have", async () => {
    let n = 0;
    for (const dir of ["grammars-src", "grammars-vendor"]) {
      const d = path.join(root, "src/textmate", dir);
      for (const f of fs.readdirSync(d).filter((f) => f.endsWith(".tmLanguage.json"))) {
        const id = f.slice(0, -".tmLanguage.json".length);
        const g = JSON.parse(fs.readFileSync(path.join(d, f), "utf8"));
        const { language, untranslated } = await compileLanguage(g, { id, version: "test" });
        expect(untranslated, id).toEqual([]);
        const generated = (await LOADERS[id]!()).default;
        expect(JSON.parse(language.grammar.body!), id).toEqual(JSON.parse(generated.body!));
        expect(language.grammar.scope, id).toBe(generated.scope);
        n++;
      }
    }
    expect(n).toBeGreaterThan(100);
  }, 120_000);

  it("records the format, names and the languages it includes", async () => {
    const lang = await compiled();
    expect(lang).toMatchObject({
      fireOpalGrammar: GRAMMAR_FORMAT,
      compiledWith: "test",
      id: "mylang",
      display: "MyLang",
      aliases: ["ml"],
      embedded: ["javascript"],
    });
    const named = (
      await compileLanguage(MYLANG, {
        id: "My",
        display: "Mine",
        aliases: ["A", "my"],
        version: "t",
      })
    ).language;
    expect(named).toMatchObject({ id: "my", display: "Mine", aliases: ["a"] });
  });

  it("pins the engine format: a change here means GRAMMAR_FORMAT changes too", async () => {
    // The engine reads what src/compile/ writes. If this hash changes, the engine reads grammars
    // differently or the compiler writes them differently: if a module compiled before the change
    // would now highlight wrongly, increment GRAMMAR_FORMAT (src/textmate/engine.ts) and list the
    // change in the changeset; either way update the hash.
    const lang = await compiled();
    const hash = createHash("sha256").update(JSON.stringify(lang.grammar)).digest("hex");
    expect(GRAMMAR_FORMAT).toBe(1);
    expect(hash.slice(0, 16)).toBe("36856caf82d2387e");
  });

  it("warns about includes that match nothing", async () => {
    const { warnings, language } = await compileLanguage(
      {
        scopeName: "source.w",
        patterns: [
          { include: "source.no-such-grammar" },
          { include: "source.js#no-such-rule" },
          { include: "source.css" },
          { include: "#local" },
          { include: "$self" },
        ],
        repository: { local: { match: "x", name: "x.w" } },
      },
      { id: "w", version: "t" },
    );
    expect(warnings).toHaveLength(2);
    expect(warnings[0]).toMatch(
      /includes source\.no-such-grammar, which Fire Opal has no grammar for/,
    );
    expect(warnings[1]).toMatch(/includes source\.js#no-such-rule: .* matches nothing/);
    // the whole of CSS resolves; JavaScript's rule doesn't, so JavaScript isn't loaded for it
    expect(language.embedded).toEqual(["css"]);
  });

  it("lists regexes it can't translate", async () => {
    const { untranslated } = await compileLanguage(
      { scopeName: "source.u", patterns: [{ match: "(?(1)a|b)", name: "x.u" }] },
      { id: "u", version: "t" },
    );
    expect(untranslated).toHaveLength(1);
    expect(untranslated[0]).toMatch(/conditional/);
  });

  it("refuses what isn't a grammar, and ids that can't be one", async () => {
    await expect(compileLanguage([], { id: "x", version: "t" })).rejects.toThrow(/isn't an object/);
    await expect(compileLanguage({ patterns: [] }, { id: "x", version: "t" })).rejects.toThrow(
      /no "scopeName"/,
    );
    await expect(compileLanguage(MYLANG, { id: "my lang", version: "t" })).rejects.toThrow(
      /can't be a language id/,
    );
  });
});

describe("a compiled language", () => {
  it("has the scopes Shiki gives the grammar", async () => {
    const lang = await compiled();
    const result = await checkScopes(shiki as ShikiModule, MYLANG, lang, [CODE]);
    expect(result.differences).toEqual([]);
    expect(result.same).toBe(result.characters);
    expect(result.characters).toBeGreaterThan(1000);
  });

  it("loads at module level, by its names, with the languages it includes", async () => {
    const lang = await compiled();
    expect(await loadLanguages([lang, "lua"])).toEqual(["lua", "mylang"]);
    expect(isLoaded("ML")).toBe(true);
    expect(isLoaded("javascript")).toBe(true);
    const scopes = scopesOf(scopeTokenizerFor("ml")!(CODE));
    expect(scopes[0]).toBe("source.mylang keyword.control.mylang");
    // `const` in the fence: JavaScript's scopes, inside the block's
    expect(scopes).toContain(
      "source.mylang meta.embedded.block.js.mylang meta.var.expr.js storage.type.js",
    );
    const html = codeToHtml("let x", { lang: "mylang", theme: THEME });
    expect(html).toContain('<span style="color:#aa0000">let</span>');
  });

  it("is a highlighter's own", async () => {
    const lang = await compiled(MYLANG, "own-lang");
    const hl = await createHighlighter({ langs: [lang], themes: [THEME] });
    expect(hl.getLoadedLanguages()).toEqual(
      expect.arrayContaining(["own-lang", "ml", "javascript", "js"]),
    );
    expect(hl.codeToTokensBase("let", { lang: "own-lang", theme: "t" })[0]![0]!.color).toBe(
      "#aa0000",
    );
    expect(() => codeToTokensBase("let", { lang: "own-lang", theme: THEME })).toThrow(
      /no language "own-lang"/,
    );
    const other = await createHighlighter({ langs: [] });
    await other.loadLanguage({ default: lang } as never);
    expect(other.getLoadedLanguages()).toContain("own-lang");
  });

  it("replaces Fire Opal's language of the same name and scope, in its set only", async () => {
    const mine = await compiled(
      { scopeName: "source.json", patterns: [{ match: "\\w+", name: "keyword.mine" }] },
      "json",
    );
    const hl = await createHighlighter({ langs: ["json", mine], themes: [THEME] });
    expect(hl.codeToTokensBase("true", { lang: "json", theme: "t" })[0]![0]!.color).toBe("#aa0000");
    await loadLanguages(["json"]);
    expect(scopesOf(scopeTokenizerFor("json")!("true"))[0]).toBe(
      "source.json constant.language.json",
    );
  });

  it("is highlighted by the rehype plugin and the markdown-it plugin", async () => {
    const lang = await compiled(MYLANG, "plugin-lang");
    await loadLanguages([lang]);
    const tree: any = {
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
              properties: { className: ["language-plugin-lang"] },
              children: [{ type: "text", value: "let x" }],
            },
          ],
        },
      ],
    };
    await rehypeFireOpal({ theme: THEME })(tree);
    expect(JSON.stringify(tree)).toContain("color:#aa0000");
    const md = MarkdownIt().use(await markdownItFireOpal({ langs: [lang], theme: THEME }));
    expect(md.render("```plugin-lang\nlet x\n```\n")).toContain(
      '<span style="color:#aa0000">let</span>',
    );
  });

  it("refuses a grammar as JSON and a module of another format", async () => {
    await expect(loadLanguages([MYLANG as never])).rejects.toThrow(
      /a grammar given as JSON can't be loaded: compile it first/,
    );
    const lang = await compiled();
    await expect(loadLanguages([{ ...lang, fireOpalGrammar: 99 }])).rejects.toThrow(
      /compiled by fire-opal test for grammar format 99; this fire-opal reads format 1/,
    );
  });
});
