// The rehype plugin: highlights `<pre><code class="language-…">` blocks with TextMate scopes and one
// or more themes, as @shikijs/rehype does, and writes the same markup (`<pre class="shiki">`,
// `<span class="line">` per line, a span per token; with several themes, the others' colours as
// CSS variables `--shiki-<name>`), so Shiki's CSS applies unchanged.
import type { Element, ElementContent, Parent, Root } from "hast";
import { hasScopes, loadLanguages, scopeTokenizerFor } from "./textmate/index";
import { Theme, type TextmateTheme } from "./textmate/theme";

export interface RehypeFireOpalOptions {
  /** One theme (a VS Code / Shiki theme's JSON, or a compiled `Theme`). */
  theme?: TextmateTheme | Theme;
  /**
   * Several themes by name (`{ light, dark, … }`): the default one's colours as `color`, the
   * others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`, …).
   */
  themes?: Record<string, TextmateTheme | Theme>;
  /**
   * With `themes`: the theme whose colours are written as `color` / `background-color`
   * (default `"light"` if there is one, else the first); `false`: every theme as variables only.
   */
  defaultColor?: string | false;
  /** The prefix of the themes' CSS variables. Default `"--shiki-"`. */
  cssVariablePrefix?: string;
  /** Keep the `language-<name>` class on `<code>`. Default false. */
  addLanguageClass?: boolean;
  /** The language of blocks without a `language-` class. Default: such blocks are left alone. */
  defaultLanguage?: string;
}

interface Named {
  key: string;
  name: string | undefined;
  theme: Theme;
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
      if (code && language && hasScopes(language)) out.push({ parent, index, code, language });
      return;
    }
    collect(node, defaultLanguage, out);
  });
}

const FONT = [
  ["font-style", 1, "italic"],
  ["font-weight", 2, "bold"],
] as const;

function decoration(fontStyle: number): string | undefined {
  if (fontStyle <= 0 || !(fontStyle & 12)) return undefined;
  return [fontStyle & 4 ? "underline" : "", fontStyle & 8 ? "line-through" : ""]
    .filter(Boolean)
    .join(" ");
}

/**
 * A highlighter for a set of themes: code in, `<pre>` out. `first` is the theme written as plain
 * `color` (undefined: every theme as variables).
 */
function blockRenderer(themes: Named[], first: Named | undefined, prefix: string) {
  const vars = themes.filter((t) => t !== first);
  const variable = (t: Named, suffix = "") => `${prefix}${t.key}${suffix}`;

  /** A token's style attribute; undefined for text in every theme's foreground. */
  function tokenStyle(styles: Array<{ color: string; fontStyle: number }>): string | undefined {
    if (styles.every((s, i) => s.color === themes[i]!.theme.foreground && s.fontStyle <= 0))
      return undefined;
    const parts: string[] = [];
    const at = (t: Named) => styles[themes.indexOf(t)]!;
    if (first) {
      const s = at(first);
      parts.push(`color:${s.color}`);
      for (const [prop, bit, value] of FONT)
        if (s.fontStyle > 0 && s.fontStyle & bit) parts.push(`${prop}:${value}`);
      const d = decoration(s.fontStyle);
      if (d) parts.push(`text-decoration:${d}`);
    }
    for (const t of vars) parts.push(`${variable(t)}:${at(t).color}`);
    // a font property any theme sets: the variable themes' values (or `inherit`)
    for (const [prop, bit, value] of FONT)
      if (styles.some((s) => s.fontStyle > 0 && s.fontStyle & bit))
        for (const t of vars) {
          const f = at(t).fontStyle;
          parts.push(`${variable(t, "-" + prop)}:${f > 0 && f & bit ? value : "inherit"}`);
        }
    if (styles.some((s) => decoration(s.fontStyle)))
      for (const t of vars)
        parts.push(
          `${variable(t, "-text-decoration")}:${decoration(at(t).fontStyle) ?? "inherit"}`,
        );
    return parts.join(";");
  }

  function preStyle(): string {
    const parts: string[] = [];
    if (first)
      parts.push(`background-color:${first.theme.background}`, `color:${first.theme.foreground}`);
    for (const t of vars)
      parts.push(
        `${variable(t)}:${t.theme.foreground}`,
        `${variable(t, "-bg")}:${t.theme.background}`,
      );
    return parts.join(";");
  }

  const className = [
    "shiki",
    ...(themes.length > 1 ? ["shiki-themes"] : []),
    ...themes.flatMap((t) => (t.name ? [t.name] : [])),
  ];

  /** `language`: a loaded language's name (lowercase). */
  return (code: string, language: string, languageClass: boolean): Element => {
    // the pieces of the code with their style attribute, neighbours of the same style merged
    const pieces: Array<{ content: string; style: string | undefined }> = [];
    for (const tok of scopeTokenizerFor(language)!(code)) {
      const style = tokenStyle(themes.map((t) => t.theme.resolve(tok.scopes)));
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
      properties: { className, style: preStyle(), tabIndex: 0 },
      children: [
        {
          type: "element",
          tagName: "code",
          properties: languageClass ? { className: [`language-${language}`] } : {},
          children,
        },
      ],
    };
  };
}

function themesOf(options: RehypeFireOpalOptions): { themes: Named[]; first: Named | undefined } {
  const named = (key: string, t: TextmateTheme | Theme): Named => ({
    key,
    name: t instanceof Theme ? undefined : t.name,
    theme: t instanceof Theme ? t : new Theme(t),
  });
  if (options.themes && Object.keys(options.themes).length) {
    const themes = Object.entries(options.themes).map(([k, t]) => named(k, t));
    const wanted = options.defaultColor;
    const first =
      wanted === false
        ? undefined
        : (themes.find((t) => t.key === (wanted ?? "light")) ??
          (wanted === undefined ? themes[0] : undefined));
    if (wanted && !first)
      throw new Error(`fire-opal: defaultColor "${wanted}" is not one of the themes`);
    // the default theme first: its colours are the plain ones
    return { themes: first ? [first, ...themes.filter((t) => t !== first)] : themes, first };
  }
  if (options.theme) {
    const t = named("default", options.theme);
    return { themes: [t], first: t };
  }
  throw new Error("fire-opal: rehypeFireOpal needs a `theme` or `themes`");
}

/**
 * The rehype plugin: highlights each `<pre><code class="language-…">` (also `lang-…`) with
 * Fire Opal, loading the languages the tree uses first. A block whose language Fire Opal doesn't
 * know is left alone (other plugins may want it: Dataview's queries), as is one without a language
 * (unless `defaultLanguage`).
 */
export default function rehypeFireOpal(options: RehypeFireOpalOptions) {
  const { themes, first } = themesOf(options);
  const render = blockRenderer(themes, first, options.cssVariablePrefix ?? "--shiki-");
  const languageClass = options.addLanguageClass ?? false;
  return async (tree: Root): Promise<void> => {
    const blocks: Block[] = [];
    collect(tree, options.defaultLanguage, blocks);
    if (!blocks.length) return;
    await loadLanguages(new Set(blocks.map((b) => b.language)));
    for (const { parent, index, code, language } of blocks) {
      let text = textOf(code.children);
      if (text.endsWith("\n")) text = text.slice(0, -1);
      parent.children[index] = render(text, language, languageClass);
    }
  };
}

export { rehypeFireOpal };
