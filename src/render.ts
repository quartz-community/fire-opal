import type { Element, ElementContent } from "hast";
import { category } from "./category";
import { Token, type TokenStream } from "./core/token";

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
 * (Prism's markup also gives entity tokens a `title`, their decoded character: added with the
 * markup languages.)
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
      const type = tokenTypes ? category(classes, inCss) : undefined;
      if (type) properties.dataTokenType = type;
      return { type: "element", tagName: "span", properties, children: render(t.content) };
    });
  };
  return render(stream);
}
