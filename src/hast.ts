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
import { styledLines } from "./lines";
import { languageOf } from "./tokens";

export interface CodeToHastOptions extends ThemeOptions {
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
  checkOptions(options, CODE_TO_HAST_OPTIONS, "codeToHast");
  const language = languageOf(options.lang);
  const pre = hastRenderer(themeStyles(options, "codeToHast"))(code, language, false);
  return { type: "root", children: [pre] };
}

/**
 * A highlighter for a set of themes: code in, `<pre>` out. `language`: a loaded language's name
 * (lowercase), or undefined for plain text; `languageClass`: write `language-<name>` on `<code>`.
 */
export function hastRenderer(styles: ThemeStyles) {
  const { preStyle, className } = styles;
  return (code: string, language: string | undefined, languageClass: boolean): Element => {
    // one `<span class="line">` per line, joined by line breaks
    const children: ElementContent[] = [];
    styledLines(code, language, styles).forEach((pieces, i) => {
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
          properties: languageClass && language ? { className: [`language-${language}`] } : {},
          children,
        },
      ],
    };
  };
}
