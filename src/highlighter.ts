// Highlighter instances, as Shiki's `createHighlighter`: languages and themes loaded into the
// instance, and its code-to-… functions, which take the names of its themes. Each has its own
// languages (its own registry: a grammar's includes resolve against the languages it loaded); the
// grammars' data and compiled regexes are shared between instances.
import type { Root } from "hast";
import { codeToANSIIn, type CodeToANSIOptions } from "./ansi";
import { type Context, isPlainLanguage } from "./context";
import { codeToHastIn, type CodeToHastOptions } from "./hast";
import { codeToHtmlIn, type CodeToHtmlOptions } from "./html";
import { checkOptions, type ThemeInput } from "./style";
import { type LanguageInput, Languages } from "./textmate/index";
import { Theme, type TextmateTheme } from "./textmate/theme";
import {
  codeToTokensBaseIn,
  type CodeToTokensBaseOptions,
  codeToTokensIn,
  type CodeToTokensOptions,
  codeToTokensWithThemesIn,
  type CodeToTokensWithThemesOptions,
  type LineToken,
  type LineTokenWithVariants,
  type TokensResult,
} from "./tokens";

/**
 * A theme to load: its JSON (or a compiled `Theme`), or a function that imports it
 * (`() => import("@shikijs/themes/nord")`, as Shiki takes them).
 */
export type ThemeToLoad =
  | ThemeInput
  | (() => Promise<ThemeInput | { default: ThemeInput }> | ThemeInput | { default: ThemeInput });

export interface HighlighterOptions {
  /**
   * Languages to load, by any of their names, with those they embed, and languages compiled by
   * `fire-opal compile` (the modules). A grammar given as JSON (Shiki's custom languages) throws:
   * compile it first.
   */
  langs?: Iterable<LanguageInput>;
  /** Themes to load; the instance's functions then take their names (`theme: "nord"`). */
  themes?: Iterable<ThemeToLoad>;
}

export interface Highlighter {
  /** As `codeToTokensBase`; `theme` can be the name of a loaded theme. */
  codeToTokensBase(
    code: string,
    options: CodeToTokensBaseOptions<ThemeInput | string>,
  ): LineToken[][];
  /** As `codeToTokensWithThemes`; themes can be names of loaded themes. */
  codeToTokensWithThemes(
    code: string,
    options: CodeToTokensWithThemesOptions<ThemeInput | string>,
  ): LineTokenWithVariants[][];
  /** As `codeToTokens`; themes can be names of loaded themes. */
  codeToTokens(code: string, options: CodeToTokensOptions<ThemeInput | string>): TokensResult;
  /** As `codeToHast`; themes can be names of loaded themes. */
  codeToHast(code: string, options: CodeToHastOptions<ThemeInput | string>): Root;
  /** As `codeToHtml`; themes can be names of loaded themes. */
  codeToHtml(code: string, options: CodeToHtmlOptions<ThemeInput | string>): string;
  /** As `codeToANSI`; the theme can be the name of a loaded theme. */
  codeToANSI(
    code: string,
    lang: string,
    theme: ThemeInput | string,
    options?: CodeToANSIOptions,
  ): string;
  /**
   * Loads languages (any of their names, or compiled modules), with those they embed. Throws for
   * a name it doesn't have.
   */
  loadLanguage(...langs: Array<LanguageInput | LanguageInput[]>): Promise<void>;
  /** Loads themes: their functions then take them by name. */
  loadTheme(...themes: Array<ThemeToLoad | ThemeToLoad[]>): Promise<void>;
  /** The languages loaded (those embedded too), by their ids and every other name of theirs. */
  getLoadedLanguages(): string[];
  /** The names of the themes loaded. */
  getLoadedThemes(): string[];
  /** A loaded theme, as it was given. Throws for one that isn't loaded. */
  getTheme(name: string): ThemeInput;
  /** Forgets the languages and themes; the instance throws after this. */
  dispose(): void;
}

const HIGHLIGHTER_OPTIONS = ["langs", "themes"];

/**
 * A highlighter with its own languages and themes, as Shiki's `createHighlighter`. The module-level
 * functions (`loadLanguages`, `codeToHtml`, …) keep their own languages, apart from every
 * highlighter's.
 */
export async function createHighlighter(options: HighlighterOptions = {}): Promise<Highlighter> {
  checkOptions(options, HIGHLIGHTER_OPTIONS, "createHighlighter");
  const languages = new Languages((name) => `await highlighter.loadLanguage("${name}")`);
  const themes = new Map<string, ThemeInput>();
  let disposed = false;
  const live = () => {
    if (disposed) throw new Error("fire-opal: the highlighter is disposed");
  };
  const ctx: Context = {
    languages,
    byName: (name, who) => {
      const t = themes.get(name);
      if (t === undefined)
        throw new Error(
          `fire-opal: ${who}: no theme "${name}" in this highlighter; load it first ` +
            `(createHighlighter({ themes }) or loadTheme)`,
        );
      return t;
    },
  };

  async function loadLanguage(...langs: Array<LanguageInput | LanguageInput[]>): Promise<void> {
    live();
    const given = langs.flat(1);
    for (const name of given)
      if (typeof name === "string" && !isPlainLanguage(name) && !languages.has(name))
        throw new Error(`fire-opal: no language "${name}"`);
    await languages.load(given);
  }

  async function loadTheme(...given: Array<ThemeToLoad | ThemeToLoad[]>): Promise<void> {
    live();
    const loaded = await Promise.all(
      given.flat(1).map(async (t) => {
        if (typeof t === "string")
          throw new Error(
            `fire-opal: Fire Opal has no themes of its own: load "${t}" as JSON ` +
              `(import("@shikijs/themes/${t}"))`,
          );
        const r = typeof t === "function" ? await t() : t;
        return (r as { default?: ThemeInput }).default ?? (r as ThemeInput);
      }),
    );
    live();
    for (const t of loaded) {
      const name = t instanceof Theme ? undefined : (t as TextmateTheme).name;
      if (name) themes.set(name, t);
    }
  }

  await Promise.all([
    loadLanguage([...(options.langs ?? [])]),
    loadTheme([...(options.themes ?? [])]),
  ]);

  const highlighter: Highlighter = {
    codeToTokensBase: (code, o) => (live(), codeToTokensBaseIn(ctx, code, o)),
    codeToTokensWithThemes: (code, o) => (live(), codeToTokensWithThemesIn(ctx, code, o)),
    codeToTokens: (code, o) => (live(), codeToTokensIn(ctx, code, o)),
    codeToHast: (code, o) => (live(), codeToHastIn(ctx, code, o)),
    codeToHtml: (code, o) => (live(), codeToHtmlIn(ctx, code, o)),
    codeToANSI: (code, lang, theme, o) => (live(), codeToANSIIn(ctx, code, lang, theme, o)),
    loadLanguage,
    loadTheme,
    getLoadedLanguages: () => (live(), languages.loadedNames()),
    getLoadedThemes: () => (live(), [...themes.keys()]),
    getTheme(name) {
      live();
      return ctx.byName(name, "getTheme");
    },
    dispose() {
      disposed = true;
      languages.clear();
      themes.clear();
    },
  };
  // `using hl = await createHighlighter(…)`, where the runtime has explicit resource management
  const dispose = (Symbol as { dispose?: symbol }).dispose;
  if (dispose) Object.defineProperty(highlighter, dispose, { value: highlighter.dispose });
  return highlighter;
}
