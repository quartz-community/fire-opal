// Code as an HTML string, in Shiki's markup (`codeToHtml`): the string `hast-util-to-html` writes
// for `codeToHast`'s tree, written directly (no hast, no serializer).
import { styledLines } from "./lines";
import {
  checkOptions,
  THEME_OPTIONS,
  type ThemeOptions,
  themeStyles,
  type ThemeStyles,
} from "./style";
import { languageOf } from "./tokens";

export interface CodeToHtmlOptions extends ThemeOptions {
  /**
   * The code's language (any of its names). It must be loaded (`loadLanguages`). Default `"text"`:
   * plain text, as are `"plaintext"`, `"txt"` and `"plain"`.
   */
  lang?: string;
}

const CODE_TO_HTML_OPTIONS = ["lang", ...THEME_OPTIONS] as const;

/**
 * `code` highlighted as Shiki's `codeToHtml` highlights it: one `<pre>`, as a string. Throws as
 * `codeToHast`.
 */
export function codeToHtml(code: string, options: CodeToHtmlOptions): string {
  checkOptions(options, CODE_TO_HTML_OPTIONS, "codeToHtml");
  const language = languageOf(options.lang);
  return htmlRenderer(themeStyles(options, "codeToHtml"))(code, language, false);
}

/** `hastRenderer`'s output as `hast-util-to-html` writes it (its default options). */
export function htmlRenderer(styles: ThemeStyles) {
  const pre =
    `<pre class="${attribute(styles.className.join(" "))}" ` +
    `style="${attribute(styles.preStyle)}" tabindex="0">`;
  // a style attribute per style string: a few dozen per theme set
  const spans = new Map<string, string>();
  const span = (style: string) => {
    let open = spans.get(style);
    if (open === undefined) spans.set(style, (open = `<span style="${attribute(style)}">`));
    return open;
  };
  return (code: string, language: string | undefined, languageClass: boolean): string => {
    let out =
      pre +
      (languageClass && language ? `<code class="language-${attribute(language)}">` : "<code>");
    styledLines(code, language, styles).forEach((pieces, i) => {
      out += i > 0 ? '\n<span class="line">' : '<span class="line">';
      for (const { content, style } of pieces)
        out += style === undefined ? text(content) : span(style) + text(content) + "</span>";
      out += "</span>";
    });
    return out + "</code></pre>";
  };
}

// as hast-util-to-html encodes (stringify-entities, hexadecimal references): text `&` and `<`;
// double-quoted attribute values `\0`, `"`, `&`, `'` and `` ` ``
const ref = (c: string) => `&#x${c.charCodeAt(0).toString(16).toUpperCase()};`;
const text = (s: string) => (/[&<]/.test(s) ? s.replace(/[&<]/g, ref) : s);
const attribute = (s: string) => (/[\0"&'`]/.test(s) ? s.replace(/[\0"&'`]/g, ref) : s);
