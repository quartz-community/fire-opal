// The textmate mode: Opal's rich tokens, labelled with the TextMate scopes VS Code's (and Shiki's)
// grammars give the same code, and coloured by a TextMate theme (a VS Code / Shiki theme's JSON).
// Prototype: JavaScript, Python and Go.
import type { Element, ElementContent } from "hast";
import { grammarFor, tokenizerFor } from "../languages";
import { Emitter, type ScopedToken, type Scoper } from "./emit";
import { bash } from "./bash";
import { javascript } from "./javascript";
import { scanGo } from "./go";
import { php } from "./php";
import { scanPython } from "./python";
import { java } from "./java";
import { scanCsharp } from "./csharp";
import { kotlinScopes } from "./kotlin";
import { jsx, tsx, typescript } from "./typescript";
import { json, scanJson } from "./json";
import { css, scanCss } from "./css";
import { scanYaml, yaml } from "./yaml";
import { html, scanHtml } from "./html";
import { embedded, markdown, scanMarkdown } from "./markdown";
import { c } from "./c";
import { cpp } from "./cpp";
import { scanRust } from "./rust";
import { scanSwift } from "./swift";
import { segments, TOKEN } from "./segments";
import { ruby } from "./ruby";
import { sql } from "./sql";
import { Theme, type Style, type TextmateTheme } from "./theme";
import { Registry, tokenize } from "./engine";
import { VENDOR_LANGUAGES, VENDOR_NAMES } from "./grammars/vendor";

export { type ScopedToken } from "./emit";
export { Theme, type Style, type TextmateTheme, type ThemeRule, FontStyle } from "./theme";

/**
 * A scoper that reads the code's text itself, for grammars that are lexical (what a name is follows
 * from the text around it): no rich tokens needed.
 */
type TextScoper = (code: string, out: Emitter) => void;

/** A scoper that only reads its segments' text, run on the code's text as one segment. */
const fromText =
  (scoper: Scoper): TextScoper =>
  (code, out) =>
    scoper([{ kind: TOKEN, text: code, type: "", cls: "", outer: "" }], out);

const SCOPERS: Record<string, { root: string; scoper?: Scoper; text?: TextScoper }> = {
  javascript: { root: "source.js", scoper: javascript },
  python: { root: "source.python", text: scanPython },
  go: { root: "source.go", text: scanGo },
  java: { root: "source.java", text: java },
  csharp: { root: "source.cs", text: scanCsharp },
  kotlin: { root: "source.kotlin", text: kotlinScopes },
  typescript: { root: "source.ts", scoper: typescript },
  tsx: { root: "source.tsx", scoper: tsx },
  jsx: { root: "source.js.jsx", scoper: jsx },
  json: { root: "source.json", scoper: json, text: scanJson },
  css: { root: "source.css", scoper: css, text: scanCss },
  yaml: { root: "source.yaml", scoper: yaml, text: scanYaml },
  markup: { root: "text.html.basic", scoper: html, text: scanHtml },
  markdown: { root: "text.html.markdown", scoper: markdown, text: scanMarkdown },
  c: { root: "source.c", scoper: c },
  cpp: { root: "source.cpp", scoper: cpp },
  rust: { root: "source.rust", text: scanRust },
  swift: { root: "source.swift", text: scanSwift },
  php: { root: "source.php", text: fromText(php) },
  ruby: { root: "source.ruby", text: fromText(ruby) },
  bash: { root: "source.shell", text: fromText(bash) },
  sql: { root: "source.sql", text: fromText(sql) },
};

/** Fence names (aliases included) to the scoper's language. */
const NAMES: Record<string, string> = {
  javascript: "javascript",
  js: "javascript",
  python: "python",
  py: "python",
  go: "go",
  java: "java",
  csharp: "csharp",
  cs: "csharp",
  "c#": "csharp",
  kotlin: "kotlin",
  kt: "kotlin",
  kts: "kotlin",
  typescript: "typescript",
  ts: "typescript",
  tsx: "tsx",
  jsx: "jsx",
  json: "json",
  css: "css",
  yaml: "yaml",
  yml: "yaml",
  markup: "markup",
  html: "markup",
  markdown: "markdown",
  md: "markdown",
  c: "c",
  h: "c",
  cpp: "cpp",
  "c++": "cpp",
  cc: "cpp",
  cxx: "cpp",
  hpp: "cpp",
  rust: "rust",
  rs: "rust",
  swift: "swift",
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
  const n = name.toLowerCase();
  return Object.hasOwn(NAMES, n) || Object.hasOwn(VENDOR_NAMES, n);
}

// Vendored grammars (src/textmate/grammars/vendor.ts: third-party TextMate grammars for languages Shiki
// hasn't), run by the engine: a registry per language, made on first use.
const vendorRegistries = new Map<string, Registry>();
function vendorTokenizer(id: string): (text: string) => ScopedToken[] {
  const [root, grammars] = VENDOR_LANGUAGES[id]!;
  return (text) => {
    let reg = vendorRegistries.get(id);
    if (!reg) vendorRegistries.set(id, (reg = new Registry(grammars)));
    const out = new Emitter(root);
    tokenize(reg, root, text, out);
    return out.tokens;
  };
}

/**
 * A tokenizer that gives TextMate scopes: the code's pieces, each with the scope stack Shiki's
 * grammar would give it. Undefined for languages without scopes.
 */
export function scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
  const lower = name.toLowerCase();
  const id = Object.hasOwn(NAMES, lower) ? NAMES[lower]! : undefined;
  if (id === undefined && Object.hasOwn(VENDOR_NAMES, lower))
    return vendorTokenizer(VENDOR_NAMES[lower]!);
  if (id === undefined || !grammarFor(id)) return undefined;
  const { root, scoper, text: scopeText } = SCOPERS[id]!;
  if (scopeText)
    return (text) => {
      const out = new Emitter(root);
      scopeText(text, out);
      return out.tokens;
    };
  const rich = tokenizerFor(id, { tokens: "rich" })!;
  return (text) => {
    const out = new Emitter(root);
    scoper!(segments(rich(text)), out);
    return out.tokens;
  };
}

// Markdown's fenced code: the scoper whose root is the grammar the fence embeds, under the stack
// the Markdown scoper gives (the content's scope instead of the grammar's root).
const embedders = new Map<string, ((code: string, prefix: string) => ScopedToken[]) | undefined>();
embedded.scoper = (scope) => {
  if (embedders.has(scope)) return embedders.get(scope);
  const id = Object.keys(SCOPERS).find((k) => SCOPERS[k]!.root === scope);
  const rich =
    id !== undefined && grammarFor(id) ? tokenizerFor(id, { tokens: "rich" }) : undefined;
  const run = rich
    ? (code: string, prefix: string) => {
        const out = new Emitter(prefix);
        const { scoper, text: scan } = SCOPERS[id!]!;
        if (scan) scan(code, out);
        else scoper!(segments(rich(code)), out);
        return out.tokens;
      }
    : undefined;
  embedders.set(scope, run);
  return run;
};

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
