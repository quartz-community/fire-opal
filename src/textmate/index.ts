// The textmate mode: Opal's rich tokens, labelled with the TextMate scopes VS Code's (and Shiki's)
// grammars give the same code, and coloured by a TextMate theme (a VS Code / Shiki theme's JSON).
// Prototype: JavaScript, Python and Go.
import type { Element, ElementContent } from "hast";
import { grammarFor, tokenizerFor } from "../languages";
import { Emitter, type ScopedToken, type Scoper } from "./emit";
import { bash } from "./bash";
import { javascript } from "./javascript";
import { go } from "./go";
import { php } from "./php";
import { python } from "./python";
import { ruby } from "./ruby";
import { segments, TOKEN } from "./segments";
import { sql } from "./sql";
import { Theme, type Style, type TextmateTheme } from "./theme";

export { type ScopedToken } from "./emit";
export { Theme, type Style, type TextmateTheme, type ThemeRule, FontStyle } from "./theme";

const SCOPERS: Record<string, { root: string; scoper: Scoper }> = {
  javascript: { root: "source.js", scoper: javascript },
  python: { root: "source.python", scoper: python },
  go: { root: "source.go", scoper: go },
  php: { root: "source.php", scoper: php },
  ruby: { root: "source.ruby", scoper: ruby },
  bash: { root: "source.shell", scoper: bash },
  sql: { root: "source.sql", scoper: sql },
};

/**
 * Scopers that read the code's text alone: their grammars (PHP, Ruby, shell, SQL) are line lexers whose
 * reading Opal's tokens don't add to (PHP's grammar even reads HTML around `<?php` as PHP), so these
 * skip the rich tokenizer.
 */
const FROM_TEXT: ReadonlySet<string> = new Set(["php", "ruby", "bash", "sql"]);

/** Fence names (aliases included) to the scoper's language. */
const NAMES: Record<string, string> = {
  javascript: "javascript",
  js: "javascript",
  python: "python",
  py: "python",
  go: "go",
  php: "php",
  ruby: "ruby",
  rb: "ruby",
  bash: "bash",
  sh: "bash",
  shell: "bash",
  zsh: "bash",
  shellscript: "bash",
  sql: "sql",
};

/** Languages with TextMate scopes, by any fence name. */
export function hasScopes(name: string): boolean {
  return Object.hasOwn(NAMES, name.toLowerCase());
}

/**
 * A tokenizer that gives TextMate scopes: the code's pieces, each with the scope stack Shiki's
 * grammar would give it. Undefined for languages without scopes.
 */
export function scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
  const id = Object.hasOwn(NAMES, name.toLowerCase()) ? NAMES[name.toLowerCase()]! : undefined;
  if (id === undefined || !grammarFor(id)) return undefined;
  const { root, scoper } = SCOPERS[id]!;
  if (FROM_TEXT.has(id))
    return (text) => {
      const out = new Emitter(root);
      scoper([{ kind: TOKEN, text, type: "", cls: "", outer: "" }], out);
      return out.tokens;
    };
  const rich = tokenizerFor(id, { tokens: "rich" })!;
  return (text) => {
    const out = new Emitter(root);
    scoper(segments(rich(text)), out);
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
