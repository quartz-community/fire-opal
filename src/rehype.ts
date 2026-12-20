import type { TokenStream } from "./core/token";
import type { Element, ElementContent, Root, RootContent } from "hast";
import { type TokenizerOptions, tokenizerFor } from "./languages";
import { type RenderOptions, toHast } from "./render";

export interface HighlightOptions extends RenderOptions, TokenizerOptions {}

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
  const tokenizer = tokenizerFor(language, { tokens: options.tokens });
  if (!tokenizer) return false;
  let stream: TokenStream;
  let children: ElementContent[];
  try {
    stream = tokenizer(textOf(code.children));
    // tokens nested deeper than Obsidian's Prism can go (it overflows its stack at about 1,000
    // to 1,300 levels) are left as text: rendering them would recurse that deep here and
    // downstream
    if (depth(stream) > MAX_DEPTH) return false;
    // rendering tokenizes again where a wrap hook highlights code inside (Markdown's fences)
    children = toHast(stream, language, options);
  } catch (error) {
    // the stack, on input Prism couldn't tokenize either: leave it as text, as Obsidian would
    if (error instanceof RangeError) return false;
    throw error;
  }
  code.children = children;
  addClass(pre, `language-${language}`);
  return true;
}

/** The deepest token nesting a code block is highlighted with. */
export const MAX_DEPTH = 1000;

/** How deeply tokens nest in `stream` (without recursion: it may be deeper than the stack). */
function depth(stream: TokenStream): number {
  let max = 0;
  const work: Array<[TokenStream, number]> = [[stream, 0]];
  for (let item = work.pop(); item; item = work.pop()) {
    const [items, d] = item;
    if (d > max) max = d;
    for (const t of items) {
      if (typeof t !== "string" && typeof t.content !== "string") work.push([t.content, d + 1]);
    }
  }
  return max;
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
