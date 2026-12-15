import type { Element, ElementContent, Root, RootContent } from "hast";
import { tokenize } from "./core/tokenize";
import { grammarFor } from "./languages";
import { type RenderOptions, toHast } from "./render";

export interface HighlightOptions extends RenderOptions {}

const LANGUAGE_PREFIXES = ["language-", "lang-"];

/** The fence's language: Prism's, from a `language-<name>` (or `lang-`) class, lowercased. */
function languageOf(code: Element): string | undefined {
  const classes = code.properties?.className;
  if (!Array.isArray(classes)) return undefined;
  for (const c of classes) {
    if (typeof c !== "string") continue;
    const lower = c.toLowerCase();
    for (const prefix of LANGUAGE_PREFIXES) {
      if (lower.startsWith(prefix) && lower.length > prefix.length)
        return lower.slice(prefix.length);
    }
  }
  return undefined;
}

function textOf(nodes: ElementContent[]): string {
  let s = "";
  for (const n of nodes) {
    if (n.type === "text") s += n.value;
    else if (n.type === "element") s += textOf(n.children);
  }
  return s;
}

function addClass(el: Element, name: string): void {
  const current = el.properties.className;
  const list = Array.isArray(current) ? current : typeof current === "string" ? [current] : [];
  if (!list.includes(name)) el.properties.className = [...list, name];
}

/** Highlights one `<pre><code class="language-…">`: false if its language isn't one we have. */
export function highlightElement(
  pre: Element,
  code: Element,
  options: HighlightOptions = {},
): boolean {
  const language = languageOf(code);
  if (!language) return false;
  const grammar = grammarFor(language);
  if (!grammar) return false;
  code.children = toHast(tokenize(textOf(code.children), grammar), language, options);
  addClass(pre, `language-${language}`);
  return true;
}

/** rehype plugin: highlights every `<pre><code class="language-…">` the way Obsidian does. */
export default function rehypeHighlight(options: HighlightOptions = {}) {
  return (tree: Root): void => {
    const visit = (node: Root | RootContent): void => {
      if (node.type !== "root" && node.type !== "element") return;
      for (const child of node.children) {
        if (
          node.type === "element" &&
          node.tagName === "pre" &&
          child.type === "element" &&
          child.tagName === "code"
        ) {
          highlightElement(node, child, options);
        } else {
          visit(child);
        }
      }
    };
    visit(tree);
  };
}
