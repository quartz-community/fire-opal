// Code as hast, in Shiki's markup (`codeToHast`): a `<pre class="shiki">` with a
// `<span class="line">` per line and a span per token, the themes' colours as `themeStyles`
// (src/style.ts) writes them.
import type { Element, ElementContent, Root } from "hast";
import {
  checkOptions,
  THEME_OPTIONS,
  type ThemeOptions,
  themeStyles,
  type ThemeInput,
  type ThemeStyles,
} from "./style";
import { type Context, defaultContext, type Tokenize, tokenizerOf } from "./context";
import { styledLines } from "./lines";

export interface CodeToHastOptions<T = ThemeInput> extends ThemeOptions<T> {
  /**
   * The code's language (any of its names). It must be loaded (`loadLanguages`). Default `"text"`:
   * plain text, as are `"plaintext"`, `"txt"` and `"plain"`.
   */
  lang?: string;
}

const CODE_TO_HAST_OPTIONS = ["lang", ...THEME_OPTIONS] as const;

/**
 * `code` highlighted as Shiki's `codeToHast` highlights it: a root with one `<pre>`. Throws for a
 * language Fire Opal doesn't have, one that isn't loaded, and an option it doesn't support
 * (Shiki's `transformers`, …).
 */
export function codeToHast(code: string, options: CodeToHastOptions): Root {
  return codeToHastIn(defaultContext, code, options);
}

export function codeToHastIn(
  ctx: Context,
  code: string,
  options: CodeToHastOptions<ThemeInput | string>,
): Root {
  checkOptions(options, CODE_TO_HAST_OPTIONS, "codeToHast");
  const tokenize = tokenizerOf(options.lang, ctx);
  const pre = hastRenderer(themeStyles(options, "codeToHast", ctx.byName))(code, tokenize);
  return { type: "root", children: [pre] };
}

/**
 * A highlighter for a set of themes: code in, `<pre>` out. `tokenize`: the language's tokenizer, or
 * undefined for plain text; `languageClass`: a name to write as `language-<name>` on `<code>`.
 */
export function hastRenderer(styles: ThemeStyles) {
  const { preStyle, className } = styles;
  return (code: string, tokenize: Tokenize | undefined, languageClass?: string): Element => {
    // one `<span class="line">` per line, joined by line breaks
    const children: ElementContent[] = [];
    styledLines(code, tokenize, styles).forEach((pieces, i) => {
      if (i > 0) children.push({ type: "text", value: "\n" });
      children.push({
        type: "element",
        tagName: "span",
        properties: { className: ["line"] },
        children: pieces.map(({ content, style }) =>
          style === undefined
            ? { type: "text", value: content }
            : {
                type: "element",
                tagName: "span",
                properties: { style },
                children: [{ type: "text", value: content }],
              },
        ),
      });
    });
    return {
      type: "element",
      tagName: "pre",
      properties: { className, style: preStyle, tabIndex: 0 },
      children: [
        {
          type: "element",
          tagName: "code",
          properties: languageClass ? { className: [`language-${languageClass}`] } : {},
          children,
        },
      ],
    };
  };
}
