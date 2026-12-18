import type { Element, ElementContent } from "hast";
import { decodeHTMLAttribute } from "entities";
import { category } from "./category";
import { Token, type TokenStream } from "./core/token";
import { tokenizerFor, wrapHooks } from "./languages";

export interface RenderOptions {
  /** Add `data-token-type` (the `--code-*` colour) to each token Obsidian colours. Default true. */
  tokenTypes?: boolean;
}

/** Prism's encoder writes a no-break space as a space (`Prism.util.encode`), so Obsidian does. */
function text(value: string): ElementContent {
  return { type: "text", value: value.replaceAll("\u00a0", " ") };
}

/**
 * A token stream as hast, the way Prism writes it: `<span class="token <type> <aliases>">`.
 * Entity tokens get a `title`, as Prism's markup `wrap` hook gives them (in every language), and
 * the languages' `wrap` hooks may replace a token's content (see `LanguageDefinition.wrap`).
 */
export function toHast(
  stream: TokenStream,
  language: string,
  options: RenderOptions = {},
): ElementContent[] {
  const tokenTypes = options.tokenTypes ?? true;
  const inCss = language === "css";
  const render = (items: TokenStream | string): ElementContent[] => {
    if (typeof items === "string") return [text(items)];
    return items.map((item): ElementContent => {
      if (typeof item === "string") return text(item);
      const t = item as Token;
      const aliases = t.alias === undefined ? [] : Array.isArray(t.alias) ? t.alias : [t.alias];
      const classes = [t.type, ...aliases];
      const properties: Element["properties"] = { className: ["token", ...classes] };
      if (t.type === "entity") properties.title = entityTitle(t.content);
      const type = tokenTypes ? category(classes, inCss) : undefined;
      if (type) properties.dataTokenType = type;
      // a wrap hook may write other code in its place (Markdown's fenced blocks, highlighted)
      let children: ElementContent[] | undefined;
      for (const wrap of wrapHooks()) {
        const inner = wrap(t);
        const tokenizer = inner && tokenizerFor(inner.language);
        if (tokenizer) children = toHast(tokenizer(inner!.code), inner!.language, options);
      }
      return {
        type: "element",
        tagName: "span",
        properties,
        children: children ?? render(t.content),
      };
    });
  };
  return render(stream);
}

/** Prism's encoding of token text in its HTML (`Prism.util.encode`). */
function encode(text: string): string {
  return text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll("\u00a0", " ");
}

/** A token's content as Prism writes it into its HTML (for the rare entity with tokens inside). */
function stringify(content: string | TokenStream): string {
  if (typeof content === "string") return encode(content);
  return content
    .map((item) => {
      if (typeof item === "string") return encode(item);
      const aliases =
        item.alias === undefined ? [] : Array.isArray(item.alias) ? item.alias : [item.alias];
      return `<span class="${["token", item.type, ...aliases].join(" ")}">${stringify(item.content)}</span>`;
    })
    .join("");
}

/**
 * The `title` an entity token has in the DOM. Prism's markup hook sets it to the token's HTML
 * with its first `&amp;` turned back into `&` (so `&lt;` stays a character reference), and the
 * browser decodes the attribute: `&lt;` becomes `<`, `\26` stays `\26`.
 */
function entityTitle(content: string | TokenStream): string {
  return decodeHTMLAttribute(stringify(content).replace("&amp;", "&"));
}
