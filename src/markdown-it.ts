// fire-opal/markdown-it: a markdown-it plugin, as @shikijs/markdown-it: fenced code highlighted
// with Fire Opal, in Shiki's markup with the fence's `language-…` class and attributes on `<code>`.
// markdown-it is never imported: its instance is typed by what the plugin uses (markdown-it 14
// and 15 both fit).
import { createHighlighter, type Highlighter } from "./highlighter";
import { attribute } from "./html";
import { checkOptions, THEME_OPTIONS, type ThemeInput, type ThemeOptions } from "./style";
import { allLanguages, type LanguageInput } from "./textmate/index";

/** What the plugin uses of a markdown-it instance. */
export interface MarkdownItLike {
  options: { highlight?: ((code: string, lang: string, attrs: string) => string) | null };
  renderer: {
    // (markdown-it's `RenderRule`: its tokens, typed loosely so that any markdown-it's fit)
    rules: { fence?: ((tokens: any[], idx: number, ...rest: any[]) => string) | undefined };
  };
}

export interface MarkdownItFireOpalSetupOptions<T = ThemeInput | string> extends ThemeOptions<T> {
  /** markdown-it's code ends with a line break; leave it out. Default true. */
  trimEndingNewline?: boolean;
  /** The language of a fence without one. Default `"text"`. */
  defaultLanguage?: string;
  /**
   * The language of a fence whose language isn't loaded. Without it, such a fence throws (as in
   * Shiki); `"text"` writes it as plain text.
   */
  fallbackLanguage?: string;
}

export interface MarkdownItFireOpalOptions extends MarkdownItFireOpalSetupOptions<ThemeInput> {
  /**
   * The languages to load (any of their names, or modules of `fire-opal compile`). Default: every
   * language, as Shiki's plugin.
   */
  langs?: Iterable<LanguageInput>;
}

const SETUP_OPTIONS = [
  ...THEME_OPTIONS,
  "trimEndingNewline",
  "defaultLanguage",
  "fallbackLanguage",
] as const;

/**
 * Shiki's plain-text languages: never replaced by `fallbackLanguage`. (Shiki's ANSI isn't Fire
 * Opal's, so it falls back like any language that isn't loaded.)
 */
const PLAIN = new Set(["text", "plaintext", "txt", "plain"]);

/**
 * The plugin, with a highlighter of its own (`langs`, and the themes of `theme` / `themes`), as
 * @shikijs/markdown-it's default export: `md.use(await markdownItFireOpal({ themes: { … } }))`.
 */
export default async function markdownItFireOpal(
  options: MarkdownItFireOpalOptions,
): Promise<(md: MarkdownItLike) => void> {
  checkOptions(options, [...SETUP_OPTIONS, "langs"], "markdownItFireOpal");
  const { langs, ...setup } = options;
  const highlighter = await createHighlighter({ langs: langs ?? allLanguages() });
  return (md) => setupMarkdownIt(md, highlighter, setup);
}

/** The plugin with a highlighter of yours (its themes by name), as @shikijs/markdown-it's. */
export function fromHighlighter(
  highlighter: Highlighter,
  options: MarkdownItFireOpalSetupOptions,
): (md: MarkdownItLike) => void {
  return (md) => setupMarkdownIt(md, highlighter, options);
}

/** Sets up `md` to highlight its fences with `highlighter`, as @shikijs/markdown-it's. */
export function setupMarkdownIt(
  md: MarkdownItLike,
  highlighter: Highlighter,
  options: MarkdownItFireOpalSetupOptions,
): void {
  checkOptions(options, SETUP_OPTIONS, "markdownItFireOpal");
  const {
    trimEndingNewline = true,
    defaultLanguage = "text",
    fallbackLanguage,
    theme,
    themes,
    defaultColor,
    cssVariablePrefix,
  } = options;
  const themeOptions = { theme, themes, defaultColor, cssVariablePrefix };
  const langs = highlighter.getLoadedLanguages();
  const fence = trackFenceToken(md);
  md.options.highlight = (code, lang = "text", _attrs) => {
    if (lang === "") lang = defaultLanguage;
    if (fallbackLanguage && !langs.includes(lang) && !PLAIN.has(lang)) lang = fallbackLanguage;
    if (trimEndingNewline && code.endsWith("\n")) code = code.slice(0, -1);
    const html = highlighter.codeToHtml(code, { ...themeOptions, lang });
    return withCodeAttributes(html, lang, fence()?.attrs ?? []);
  };
}

/**
 * markdown-it doesn't give the highlight function the fence token (whose attributes plugins like
 * markdown-it-attrs set): the token of the fence being rendered, as @shikijs/markdown-it tracks it.
 */
function trackFenceToken(
  md: MarkdownItLike,
): () => { attrs?: Array<[string, string]> | null } | undefined {
  let token: { attrs?: Array<[string, string]> | null } | undefined;
  const render = md.renderer.rules.fence;
  if (!render) return () => undefined;
  md.renderer.rules.fence = function (this: unknown, tokens, idx, ...rest) {
    const prev = token;
    token = tokens[idx];
    try {
      return render.call(this, tokens, idx, ...rest);
    } finally {
      token = prev;
    }
  };
  return () => token;
}

/**
 * `<code>` with the fence's classes and `language-<lang>`, then its other attributes, as
 * @shikijs/markdown-it writes them. (The `<pre>`'s tag ends at the first `tabindex="0"><code>`: an
 * attribute value can't hold it, its `"` would be escaped.)
 */
function withCodeAttributes(html: string, lang: string, attrs: Array<[string, string]>): string {
  const at = html.indexOf('tabindex="0"><code>') + 'tabindex="0">'.length;
  const classes = attrs.filter(([n, v]) => n === "class" && v).map(([, v]) => v);
  let tag = `<code class="${attribute([...classes, `language-${lang}`].join(" "))}"`;
  for (const [name, value] of attrs) if (name !== "class") tag += ` ${name}="${attribute(value)}"`;
  return html.slice(0, at) + tag + ">" + html.slice(at + "<code>".length);
}
