// The rich mode: Opal's tokens labelled with the TextMate scopes Shiki's grammars give the code,
// coloured by a TextMate theme (a VS Code / Shiki theme's JSON). Languages are Shiki's grammars,
// compiled to JavaScript (src/textmate/grammars/, run by src/textmate/engine.ts), and for Java,
// Kotlin, JSON, CSS, YAML and Rust hand-written scanners that give the same scopes faster. A
// language embedded in another (a Markdown fence, HTML's `<script>`) is always run by its grammar,
// hand-written scanner or not.
import type { Element, ElementContent } from "hast";
import { Emitter, type ScopedToken } from "./emit";
import { Registry, tokenize } from "./engine";
import { ALIASES, BUNDLED, GRAMMARS, LANGS } from "./grammars/index";
import { java } from "./java";
import { scanCss } from "./css";
import { scanJson } from "./json";
import { kotlinScopes } from "./kotlin";
import { scanRust } from "./rust";
import { scanYaml } from "./yaml";
import { Theme, type Style, type TextmateTheme } from "./theme";

export { type ScopedToken } from "./emit";
export { Theme, type Style, type TextmateTheme, type ThemeRule, FontStyle } from "./theme";

/** The hand-written scanners: the code's text in, its scopes out (exactly the grammar's). */
const HAND: Record<string, (code: string, out: Emitter) => void> = {
  java,
  kotlin: kotlinScopes,
  json: scanJson,
  css: scanCss,
  yaml: scanYaml,
  rust: scanRust,
};

/** Names Opal knows languages by besides Shiki's (Prism's, Opal's earlier ones). */
const OTHER_NAMES: Record<string, string> = {
  markup: "html",
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
};

const PUBLIC = new Set(BUNDLED);

/** The grammar id of a language name (any alias, any case), if Opal has the language. */
function idOf(name: string): string | undefined {
  const n = name.toLowerCase();
  if (PUBLIC.has(n)) return n;
  if (Object.hasOwn(ALIASES, n)) return ALIASES[n];
  if (Object.hasOwn(OTHER_NAMES, n)) return OTHER_NAMES[n];
  return undefined;
}

/** Languages with TextMate scopes, by any name. */
export function hasScopes(name: string): boolean {
  return idOf(name) !== undefined;
}

// one registry for every language: as in a Shiki highlighter, a grammar's includes of other
// languages (Markdown's fences) resolve against the languages there
const registry = new Registry();
const added = new Set<string>();
/** A grammar and those it embeds (theirs first), into the registry. */
function add(id: string): void {
  if (added.has(id)) return;
  added.add(id);
  for (const e of LANGS[id]?.[1] ?? []) add(e);
  registry.add(GRAMMARS[id]!);
}
for (const id of BUNDLED) add(id);

/**
 * A tokenizer that gives TextMate scopes: the code's pieces, each with the scope stack Shiki's
 * grammar gives it. Undefined for languages without scopes.
 */
export function scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
  const id = idOf(name);
  if (id === undefined) return undefined;
  const root = LANGS[id]![0];
  const hand = Object.hasOwn(HAND, id) ? HAND[id] : undefined;
  if (hand)
    return (text) => {
      const out = new Emitter(root);
      hand(text, out);
      return out.tokens;
    };
  return (text) => {
    const out = new Emitter(root);
    tokenize(registry, root, text, out);
    return out.tokens;
  };
}

/** A themed token: content, colour and font style (vscode-textmate's bits). */
export interface ThemedToken extends Style {
  content: string;
}

const themes = new WeakMap<object, Theme>();

/** A theme, compiled once per theme object. */
export function compileTheme(theme: TextmateTheme | Theme): Theme {
  if (theme instanceof Theme) return theme;
  let t = themes.get(theme);
  if (!t) themes.set(theme, (t = new Theme(theme)));
  return t;
}

/** `code`'s tokens with a theme's colours, neighbours of the same style merged. */
export function highlightWithTheme(
  code: string,
  name: string,
  theme: TextmateTheme | Theme,
): ThemedToken[] | undefined {
  const tokenize = scopeTokenizerFor(name);
  if (!tokenize) return undefined;
  const t = compileTheme(theme);
  const out: ThemedToken[] = [];
  let last: ThemedToken | undefined;
  for (const tok of tokenize(code)) {
    const s = t.resolve(tok.scopes);
    if (last && last.color === s.color && last.fontStyle === s.fontStyle)
      last.content += tok.content;
    else out.push((last = { content: tok.content, color: s.color, fontStyle: s.fontStyle }));
  }
  return out;
}

/** Themed tokens as hast: a `<span style="color: …">` per token (plain text in the default colour). */
export function themedHast(tokens: readonly ThemedToken[], theme: Theme): ElementContent[] {
  const out: ElementContent[] = [];
  for (const t of tokens) {
    if (t.color === theme.foreground && t.fontStyle <= 0) {
      out.push({ type: "text", value: t.content });
      continue;
    }
    let style = `color:${t.color}`;
    if (t.fontStyle > 0) {
      if (t.fontStyle & 1) style += ";font-style:italic";
      if (t.fontStyle & 2) style += ";font-weight:bold";
      if (t.fontStyle & 12)
        style += `;text-decoration:${[t.fontStyle & 4 ? "underline" : "", t.fontStyle & 8 ? "line-through" : ""].filter(Boolean).join(" ")}`;
    }
    const span: Element = {
      type: "element",
      tagName: "span",
      properties: { style },
      children: [{ type: "text", value: t.content }],
    };
    out.push(span);
  }
  return out;
}
