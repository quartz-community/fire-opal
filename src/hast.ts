// Code as hast, in Shiki's markup (`codeToHast`): a `<pre class="shiki">` with a
// `<span class="line">` per line and a span per token, the themes' colours as `themeStyles`
// (src/style.ts) writes them.
import type { Element, ElementContent, Root } from "hast";
import {
  checkOptions,
  THEME_OPTIONS,
  type ThemeOptions,
  themeStyles,
  type ThemeStyles,
} from "./style";
import { hasScopes, type ScopedToken, scopeTokenizerFor } from "./textmate/index";

export interface CodeToHastOptions extends ThemeOptions {
  /**
   * The code's language (any of its names). It must be loaded (`loadLanguages`). Default `"text"`:
   * plain text, as are `"plaintext"`, `"txt"` and `"plain"`.
   */
  lang?: string;
}

const CODE_TO_HAST_OPTIONS = ["lang", ...THEME_OPTIONS] as const;

/** Shiki's plain-text languages: the code in the theme's colours, not tokenized. */
const PLAIN = new Set(["text", "plaintext", "txt", "plain"]);

/** Whether `lang` is one of Shiki's plain-text languages (or none). */
function isPlainLanguage(lang: string | undefined): boolean {
  return !lang || PLAIN.has(lang.toLowerCase());
}

/**
 * `code` highlighted as Shiki's `codeToHast` highlights it: a root with one `<pre>`. Throws for a
 * language Fire Opal doesn't have, one that isn't loaded, and an option it doesn't support
 * (Shiki's `transformers`, …).
 */
export function codeToHast(code: string, options: CodeToHastOptions): Root {
  checkOptions(options, CODE_TO_HAST_OPTIONS, "codeToHast");
  const lang = options.lang;
  if (!isPlainLanguage(lang) && !hasScopes(lang!))
    throw new Error(`fire-opal: no language "${lang}"`);
  const pre = hastRenderer(themeStyles(options, "codeToHast"))(
    code,
    isPlainLanguage(lang) ? undefined : lang!,
    false,
  );
  return { type: "root", children: [pre] };
}

/**
 * A highlighter for a set of themes: code in, `<pre>` out. `language`: a loaded language's name
 * (lowercase), or undefined for plain text; `languageClass`: write `language-<name>` on `<code>`.
 */
export function hastRenderer({ themes, tokenStyle, preStyle, className }: ThemeStyles) {
  return (code: string, language: string | undefined, languageClass: boolean): Element => {
    // Shiki's lines end at `\r?\n`, and leave the `\r` out
    code = code.replace(/\r\n/g, "\n");
    const tokens: Iterable<ScopedToken> =
      language === undefined ? [] : scopeTokenizerFor(language)!(code);
    // the pieces of the code with their style attribute, neighbours of the same style merged
    const pieces: Array<{ content: string; style: string | undefined }> =
      language === undefined ? [{ content: code, style: undefined }] : [];
    for (const tok of tokens) {
      const style = tokenStyle(themes.map((t) => t.resolve(tok.scopes)));
      const last = pieces[pieces.length - 1];
      if (last && last.style === style) last.content += tok.content;
      else pieces.push({ content: tok.content, style });
    }

    // one `<span class="line">` per line, joined by line breaks
    const lines: Element[] = [];
    let line: ElementContent[] = [];
    const endLine = () => {
      lines.push({
        type: "element",
        tagName: "span",
        properties: { className: ["line"] },
        children: line,
      });
      line = [];
    };
    for (const { content, style } of pieces) {
      const parts = content.split("\n");
      parts.forEach((part, i) => {
        if (i > 0) endLine();
        if (!part) return;
        line.push(
          style === undefined
            ? { type: "text", value: part }
            : {
                type: "element",
                tagName: "span",
                properties: { style },
                children: [{ type: "text", value: part }],
              },
        );
      });
    }
    endLine();
    const children: ElementContent[] = [];
    lines.forEach((l, i) => {
      if (i > 0) children.push({ type: "text", value: "\n" });
      children.push(l);
    });
    return {
      type: "element",
      tagName: "pre",
      properties: { className, style: preStyle, tabIndex: 0 },
      children: [
        {
          type: "element",
          tagName: "code",
          properties: languageClass && language ? { className: [`language-${language}`] } : {},
          children,
        },
      ],
    };
  };
}
