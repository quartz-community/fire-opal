// The rehype plugin: highlights `<pre><code class="language-…">` blocks with TextMate scopes and one
// or more themes, as @shikijs/rehype does, and writes the same markup (`<pre class="shiki">`,
// `<span class="line">` per line, a span per token; with several themes, the others' colours as
// CSS variables `--shiki-<name>`), so Shiki's CSS applies unchanged.
import type { Element, ElementContent, Parent, Root } from "hast";
import { hastRenderer } from "./hast";
import { type ThemeOptions, themeStyles } from "./style";
import { defaultLanguages, loadLanguages, scopeTokenizerFor } from "./textmate/index";

export interface RehypeFireOpalOptions extends ThemeOptions {
  /** Keep the `language-<name>` class on `<code>`. Default false. */
  addLanguageClass?: boolean;
  /** The language of blocks without a `language-` class. Default: such blocks are left alone. */
  defaultLanguage?: string;
}

interface Block {
  parent: Parent;
  index: number;
  code: Element;
  language: string;
}

const LANGUAGE_PREFIXES = ["language-", "lang-"];

/** The language a `<code>` names in its class (`language-ts`, `lang-ts`). */
function languageOf(code: Element): string | undefined {
  const classes = code.properties?.className;
  if (!Array.isArray(classes)) return undefined;
  for (const c of classes) {
    if (typeof c !== "string") continue;
    for (const prefix of LANGUAGE_PREFIXES)
      if (c.startsWith(prefix) && c.length > prefix.length) return c.slice(prefix.length);
  }
  return undefined;
}

function textOf(nodes: readonly ElementContent[]): string {
  let s = "";
  for (const n of nodes) {
    if (n.type === "text") s += n.value;
    else if (n.type === "element") s += textOf(n.children);
  }
  return s;
}

/** The `<code>` a `<pre>` wraps: its only element child (whitespace around it allowed). */
function codeOf(pre: Element): Element | undefined {
  let code: Element | undefined;
  for (const c of pre.children) {
    if (c.type === "element") {
      if (code || c.tagName !== "code") return undefined;
      code = c;
    } else if (c.type === "text" && c.value.trim()) return undefined;
  }
  return code;
}

function collect(parent: Parent, defaultLanguage: string | undefined, out: Block[]): void {
  parent.children.forEach((node, index) => {
    if (node.type !== "element") return;
    if (node.tagName === "pre") {
      const code = codeOf(node);
      const language = code && (languageOf(code) ?? defaultLanguage)?.toLowerCase();
      if (code && language && defaultLanguages.has(language))
        out.push({ parent, index, code, language });
      return;
    }
    collect(node, defaultLanguage, out);
  });
}

/**
 * The rehype plugin: highlights each `<pre><code class="language-…">` (also `lang-…`) with
 * Fire Opal, loading the languages the tree uses first. A block whose language Fire Opal doesn't
 * know is left alone (other plugins may want it: Dataview's queries), as is one without a language
 * (unless `defaultLanguage`).
 */
export default function rehypeFireOpal(options: RehypeFireOpalOptions) {
  const render = hastRenderer(themeStyles(options, "rehypeFireOpal"));
  const languageClass = options.addLanguageClass ?? false;
  return async (tree: Root): Promise<void> => {
    const blocks: Block[] = [];
    collect(tree, options.defaultLanguage, blocks);
    if (!blocks.length) return;
    await loadLanguages(new Set(blocks.map((b) => b.language)));
    for (const { parent, index, code, language } of blocks) {
      let text = textOf(code.children);
      if (text.endsWith("\n")) text = text.slice(0, -1);
      parent.children[index] = render(
        text,
        scopeTokenizerFor(language),
        languageClass ? language : undefined,
      );
    }
  };
}

export { rehypeFireOpal };
