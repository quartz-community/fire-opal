// The rehype plugin: highlights `<pre><code class="language-…">` blocks with TextMate scopes and one
// or more themes, as @shikijs/rehype does, and writes the same markup (`<pre class="shiki">`,
// `<span class="line">` per line, a span per token; with several themes, the others' colours as
// CSS variables `--shiki-<name>`), so Shiki's CSS applies unchanged.
import type { Element, ElementContent, Parent, Root } from "hast";
import { compileTheme, hasScopes, loadLanguages, scopeTokenizerFor } from "./textmate/index";
import { Theme, type Style, type TextmateTheme } from "./textmate/theme";

export interface RehypeFireOpalOptions {
  /** One theme (a VS Code / Shiki theme's JSON, or a compiled `Theme`). */
  theme?: TextmateTheme | Theme;
  /**
   * Several themes by name (`{ light, dark, … }`): the default one's colours as `color`, the
   * others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`, …).
   */
  themes?: Record<string, TextmateTheme | Theme | undefined | null>;
  /**
   * With `themes`: the theme whose colours are written as `color` / `background-color`
   * (default `"light"` if there is one, else the first); `"light-dark()"`: CSS's `light-dark()` of
   * the `light` and `dark` themes; `false`: every theme as variables only.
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

/** A style as Shiki's `getTokenStyleObject` writes it: CSS properties in its order. */
function styleObject(s: Style): Map<string, string> {
  const m = new Map<string, string>();
  if (s.color) m.set("color", s.color);
  const f = s.fontStyle;
  if (f > 0) {
    if (f & 1) m.set("font-style", "italic");
    if (f & 2) m.set("font-weight", "bold");
    const d = [f & 4 ? "underline" : "", f & 8 ? "line-through" : ""].filter(Boolean).join(" ");
    if (d) m.set("text-decoration", d);
  }
  return m;
}

interface Themes {
  /** In Shiki's order: the default theme first. */
  themes: Named[];
  /** `theme` (one theme, plain colours) or `themes` (CSS variables). */
  multi: boolean;
  /** With `themes`: the default colour (a theme's key or `light-dark()`); false: none. */
  defaultColor: string | false;
}

/**
 * A highlighter for a set of themes: code in, `<pre>` out, styles as Shiki's `codeToHast` writes
 * them (`flatTokenVariants`, `mapThemeColors`).
 */
function blockRenderer({ themes, multi, defaultColor }: Themes, prefix: string) {
  const lightDark = multi && defaultColor === "light-dark()" && themes.length > 1;
  const light = themes.findIndex((t) => t.key === "light");
  const dark = themes.findIndex((t) => t.key === "dark");
  if (lightDark && (light === -1 || dark === -1))
    throw new Error('fire-opal: defaultColor "light-dark()" needs a `light` and a `dark` theme');
  const variable = (t: Named, key: string) =>
    prefix + t.key + (key === "color" ? "" : key === "background-color" ? "-bg" : "-" + key);

  /** A token's style attribute; undefined for text in every theme's foreground. */
  function tokenStyle(styles: Style[]): string | undefined {
    if (styles.every((s, i) => s.color === themes[i]!.theme.foreground && s.fontStyle <= 0))
      return undefined;
    const objects = styles.map(styleObject);
    if (!multi) return [...objects[0]!].map(([k, v]) => `${k}:${v}`).join(";");
    const keys: string[] = [];
    for (const o of objects) for (const k of o.keys()) if (!keys.includes(k)) keys.push(k);
    const parts: string[] = [];
    objects.forEach((o, idx) => {
      for (const key of keys) {
        const value = o.get(key) ?? "inherit";
        if (idx === 0 && defaultColor !== false && key === "color") {
          if (lightDark) {
            const l = objects[light]!.get(key) ?? "inherit";
            const d = objects[dark]!.get(key) ?? "inherit";
            parts.push(`${key}:light-dark(${l}, ${d})`, `${variable(themes[idx]!, key)}:${value}`);
          } else parts.push(`${key}:${value}`);
        } else parts.push(`${variable(themes[idx]!, key)}:${value}`);
      }
    });
    return parts.join(";");
  }

  function preStyle(): string {
    if (!multi)
      return `background-color:${themes[0]!.theme.background};color:${themes[0]!.theme.foreground}`;
    const colors = (prop: "foreground" | "background") =>
      themes
        .map((t, idx) => {
          const value = t.theme[prop] || "inherit";
          const cssVar = `${prefix}${t.key}${prop === "background" ? "-bg" : ""}:${value}`;
          if (idx > 0 || defaultColor === false) return cssVar;
          if (!lightDark) return value;
          return `light-dark(${themes[light]!.theme[prop] || "inherit"}, ${themes[dark]!.theme[prop] || "inherit"});${cssVar}`;
        })
        .join(";");
    const fg = colors("foreground");
    const bg = colors("background");
    return defaultColor === false ? `${fg};${bg}` : `background-color:${bg};color:${fg}`;
  }

  const className = [
    "shiki",
    ...(multi ? ["shiki-themes"] : []),
    ...themes.flatMap((t) => (t.name ? [t.name] : [])),
  ];

  /** `language`: a loaded language's name (lowercase). */
  return (code: string, language: string, languageClass: boolean): Element => {
    // Shiki's lines end at `\r?\n`, and leave the `\r` out
    code = code.replace(/\r\n/g, "\n");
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

function themesOf(options: RehypeFireOpalOptions): Themes {
  const named = (key: string, t: TextmateTheme | Theme): Named => ({
    key,
    name: t instanceof Theme ? undefined : t.name,
    theme: compileTheme(t),
  });
  // as Shiki: themes given as undefined (or null) are left out
  const entries = Object.entries(options.themes ?? {}).filter(([, t]) => t);
  if (entries.length) {
    let themes = entries.map(([k, t]) => named(k, t!));
    const wanted = options.defaultColor;
    let defaultColor: string | false;
    if (wanted === false) defaultColor = false;
    else if (wanted === "light-dark()") defaultColor = wanted;
    else if (wanted === undefined)
      // Shiki's default is `light` (an error without one); here the first theme then
      defaultColor = themes.some((t) => t.key === "light") ? "light" : themes[0]!.key;
    else if (themes.some((t) => t.key === wanted)) defaultColor = wanted;
    else throw new Error(`fire-opal: defaultColor "${wanted}" is not one of the themes`);
    // the default theme first: its colours are the plain ones
    if (defaultColor !== false && defaultColor !== "light-dark()") {
      const first = themes.find((t) => t.key === defaultColor)!;
      themes = [first, ...themes.filter((t) => t !== first)];
    }
    return { themes, multi: true, defaultColor };
  }
  if (options.theme)
    return { themes: [named("default", options.theme)], multi: false, defaultColor: "default" };
  throw new Error("fire-opal: rehypeFireOpal needs a `theme` or `themes`");
}

/**
 * The rehype plugin: highlights each `<pre><code class="language-…">` (also `lang-…`) with
 * Fire Opal, loading the languages the tree uses first. A block whose language Fire Opal doesn't
 * know is left alone (other plugins may want it: Dataview's queries), as is one without a language
 * (unless `defaultLanguage`).
 */
export default function rehypeFireOpal(options: RehypeFireOpalOptions) {
  const render = blockRenderer(themesOf(options), options.cssVariablePrefix ?? "--shiki-");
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
