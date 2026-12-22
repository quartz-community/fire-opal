// The TextMate mode: Opal's tokens labelled with the TextMate scopes Shiki's grammars give the code,
// coloured by a TextMate theme (a VS Code / Shiki theme's JSON). Languages are TextMate grammars
// (Shiki's, Opal's own and vendored ones), compiled to JavaScript (src/textmate/grammars/, run by
// src/textmate/engine.ts), and for Java, Kotlin, JSON, CSS, YAML and Rust hand-written scanners
// that give the same scopes faster (on ASCII text; the grammar runs on other text). A language
// embedded in another (a Markdown fence, HTML's `<script>`) is always run by its grammar.
//
// Grammars load on demand: `await loadLanguages([...])` imports each language's module (a chunk of
// its own), and those of the languages it embeds; tokenizing is synchronous after that.
import type { Element, ElementContent } from "hast";
import { Emitter, type ScopedToken } from "./emit";
import { type GrammarData, Registry, tokenize } from "./engine";
import { ALIASES, BUNDLED, LANGS, LOADERS } from "./grammars/index";
import { Theme, type Style, type TextmateTheme } from "./theme";

export { type ScopedToken } from "./emit";
export { Theme, type Style, type TextmateTheme, type ThemeRule, FontStyle } from "./theme";

type Scanner = (code: string, out: Emitter) => void;

/** The hand-written scanners: the code's text in, its scopes out (exactly the grammar's). */
const HAND: Record<string, () => Promise<Scanner>> = {
  java: () => import("./java").then((m) => m.java),
  kotlin: () => import("./kotlin").then((m) => m.kotlinScopes),
  json: () => import("./json").then((m) => m.scanJson),
  css: () => import("./css").then((m) => m.scanCss),
  yaml: () => import("./yaml").then((m) => m.scanYaml),
  rust: () => import("./rust").then((m) => m.scanRust),
};

/**
 * Names the TextMate mode knows languages by besides Shiki's ids and aliases: Prism's (Obsidian's
 * fence names, so that a fence gets the TextMate mode whenever there is a grammar for its
 * language) and Opal's earlier ones. Shiki's own names win where both have one.
 */
const OTHER_NAMES: Record<string, string> = {
  markup: "html",
  h: "c",
  hpp: "cpp",
  cc: "cpp",
  cxx: "cpp",
  apacheconf: "apache",
  django: "jinja",
  jinja2: "jinja",
  fortran: "fortran-free-form",
  gradle: "groovy",
  nasm: "asm",
  rest: "rst",
  vbnet: "vb",
  "splunk-spl": "splunk",
  arduino: "cpp",
  ino: "cpp",
  editorconfig: "ini",
  jsonp: "javascript",
  mata: "stata",
  mongodb: "javascript",
  flow: "typescript",
  n4js: "typescript",
  n4jsd: "typescript",
  opencl: "c",
  // Prism's markup names for XML documents
  svg: "xml",
  mathml: "xml",
  ssml: "xml",
  atom: "xml",
  rss: "xml",
  // Prism's other names (its components.json, 1.30)
  autohotkey: "ahk",
  gawk: "awk",
  oscript: "bsl",
  dotnet: "csharp",
  cilkc: "c",
  "cilk-c": "c",
  cilkcpp: "cpp",
  "cilk-cpp": "cpp",
  cilk: "cpp",
  gettext: "po",
  gni: "gn",
  mustache: "handlebars",
  jsdoc: "javascript",
  webmanifest: "json",
  context: "latex",
  emacs: "emacs-lisp",
  objectivec: "objective-c",
  objectpascal: "pascal",
  pq: "powerquery",
  mscript: "powerquery",
  purs: "purescript",
  rkt: "racket",
  cshtml: "razor",
  "shell-session": "shellsession",
  "sh-session": "shellsession",
  sol: "solidity",
  rq: "sparql",
  trig: "turtle",
  "visual-basic": "vb",
  vba: "vb",
  mathematica: "wolfram",
  nb: "wolfram",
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

/** Languages with TextMate scopes, by any name (loaded or not). */
export function hasScopes(name: string): boolean {
  return idOf(name) !== undefined;
}

/** The hosts of grammars/fences.ts (scripts/textmate/gen-fences.ts's HOSTS). */
const FENCE_HOSTS = new Set(["markdown", "mdx", "mdc", "asciidoc"]);
/** grammars/fences.ts: loaded with the first host. */
let fenceData: Record<string, Record<string, string>> | undefined;
/** It by host and fence name, built on first use. */
let fenceTable: Map<string, Map<string, string[]>> | undefined;

async function loadFences(): Promise<void> {
  fenceData = (await import("./grammars/fences")).FENCES;
}

function fences(): Map<string, Map<string, string[]>> {
  if (fenceTable) return fenceTable;
  fenceTable = new Map();
  for (const [host, byLanguage] of Object.entries(fenceData!)) {
    const names = new Map<string, string[]>();
    for (const [languages, list] of Object.entries(byLanguage))
      for (const name of list.split(" ")) names.set(name, languages.split("+"));
    fenceTable.set(host, names);
  }
  return fenceTable;
}

/**
 * The languages a host language's grammar embeds in a code block whose info string is `info`
 * (```` ```py title="x" ````: its first word, any case), as the host's own fence rules decide:
 * Markdown, MDX, MDC and AsciiDoc (```` ``` ```` fences, AsciiDoc's `[source,py]` too), by any of
 * their names, once the host is loaded. Language ids, to load (`loadLanguages`) so that the block
 * is highlighted; [] for a name the host's grammar doesn't embed, or another host. The host's
 * names can differ from Fire Opal's: Markdown's `rpy` is Python (Fire Opal's `rpy` is Ren'Py),
 * its `pl` Perl.
 */
export function fenceLanguages(host: string, info: string): string[] {
  const id = idOf(host);
  if (id === undefined || !FENCE_HOSTS.has(id)) return [];
  loadedId(host);
  const word = info
    .trim()
    .split(/[\s,:?{]/, 1)[0]!
    .toLowerCase();
  return [...(fences().get(id)?.get(word) ?? [])];
}

// one registry for every language loaded: as in a Shiki highlighter, a grammar's includes of other
// languages (Markdown's fences) resolve against the languages loaded
const registry = new Registry();
/** Languages whose grammars (and those they embed) are in the registry. */
const loaded = new Set<string>();
const scanners = new Map<string, Scanner>();
const loading = new Map<string, Promise<void>>();

/** A language's grammar and those it embeds, theirs first. */
function closure(id: string, out: string[] = []): string[] {
  if (out.includes(id)) return out;
  out.push(id);
  for (const e of LANGS[id]?.[1] ?? []) closure(e, out);
  return out;
}

async function load(id: string): Promise<void> {
  const ids = closure(id).reverse();
  const [grammars, scanner] = await Promise.all([
    Promise.all(ids.map((i) => LOADERS[i]!().then((m): GrammarData => m.default))),
    Object.hasOwn(HAND, id) ? HAND[id]!() : undefined,
    !fenceData && ids.some((i) => FENCE_HOSTS.has(i)) ? loadFences() : undefined,
  ]);
  for (const g of grammars) registry.add(g);
  for (const i of ids) loaded.add(i);
  if (scanner) scanners.set(id, scanner);
}

/**
 * Loads languages for the TextMate mode (any of their names; names Opal doesn't know are left out),
 * with the languages they embed (as Shiki does: HTML's JavaScript and CSS, PHP's HTML, …). A
 * language a loaded one can embed but doesn't need (Markdown's fences) is highlighted inside it
 * once it is loaded too. Resolves to the languages' ids.
 */
export async function loadLanguages(names: Iterable<string>): Promise<string[]> {
  const ids: string[] = [];
  for (const name of names) {
    const id = idOf(name);
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  await Promise.all(
    ids.map((id) => {
      if (loaded.has(id) && (!Object.hasOwn(HAND, id) || scanners.has(id))) return;
      let p = loading.get(id);
      if (!p) {
        loading.set(id, (p = load(id)));
        p.catch(() => loading.delete(id));
      }
      return p;
    }),
  );
  return ids;
}

/** Whether a language is loaded (any of its names). */
export function isLoaded(name: string): boolean {
  const id = idOf(name);
  return id !== undefined && loaded.has(id) && (!Object.hasOwn(HAND, id) || scanners.has(id));
}

/** The language's id, if it is known; an error if it isn't loaded. */
function loadedId(name: string): string | undefined {
  const id = idOf(name);
  if (id !== undefined && !isLoaded(id))
    throw new Error(
      `Opal: the language "${name}" isn't loaded: await loadLanguages(["${name}"]) first`,
    );
  return id;
}

/**
 * A tokenizer that gives TextMate scopes: the code's pieces, each with the scope stack Shiki's
 * grammar gives it. Undefined for languages Opal doesn't have; an error for those not loaded
 * (`loadLanguages`).
 */
export function scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
  const id = loadedId(name);
  if (id === undefined) return undefined;
  const root = LANGS[id]![0];
  const scan = scanners.get(id);
  const grammar = (text: string) => {
    const out = new Emitter(root);
    tokenize(registry, root, text, out);
    return out.tokens;
  };
  if (!scan) return grammar;
  return (text) => {
    // The scanners give the grammar's scopes on ASCII text. Other characters (from U+0080), where
    // Oniguruma's Unicode words and boundaries decide, are left to the grammar, unless they are
    // all inside comments and quoted strings, where the scanners read them as the grammar does
    // (test/textmate/hand-vs-grammar.test.ts); so is a lone `\r`. Shiki's lines end at `\r?\n`,
    // without the `\r`: the scanners see `\n` line ends only.
    if (!OTHER_TEXT.test(text)) return scanned(scan, text, new Emitter(root));
    if (LONE_CR.test(text)) return grammar(text);
    const tokens = scanned(scan, text, new Emitter(root));
    return tokens.every((t) => ASCII.test(t.content) || QUOTED.test(t.scopes))
      ? tokens
      : grammar(text);
  };
}

/** Text the hand-written scanners may not read as the grammar does. */
const OTHER_TEXT = /[^\0-\x7f]|\r(?!\n)/;
const LONE_CR = /\r(?!\n)/;
const ASCII = /^[\0-\x7f]*$/;
/** A comment or a quoted string (not YAML's plain scalars, `string.unquoted`) innermost. */
const QUOTED = / (?:comment|string\.(?!unquoted))[^ ]*$/;

/** A scanner's tokens for `text`, its `\r\n` line ends read as `\n`. */
function scanned(scan: Scanner, text: string, out: Emitter): ScopedToken[] {
  if (!text.includes("\r")) {
    scan(text, out);
    return out.tokens;
  }
  scan(text.replace(/\r\n/g, "\n"), out);
  return withCarriageReturns(out.tokens, text);
}

/**
 * Tokens of `text` with its `\r\n` line ends as `\n`, given back their `\r`s: each in the token
 * of the line break after it.
 */
function withCarriageReturns(tokens: ScopedToken[], text: string): ScopedToken[] {
  let at = 0;
  for (const t of tokens) {
    if (!t.content.includes("\n")) {
      at += t.content.length;
      continue;
    }
    let content = "";
    let from = 0;
    for (let nl = t.content.indexOf("\n"); nl !== -1; nl = t.content.indexOf("\n", from)) {
      content += t.content.slice(from, nl);
      at += nl - from;
      if (text.charCodeAt(at) === 13) {
        content += "\r";
        at++;
      }
      content += "\n";
      at++;
      from = nl + 1;
    }
    content += t.content.slice(from);
    at += t.content.length - from;
    t.content = content;
  }
  return tokens;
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

/**
 * `code`'s tokens with a theme's colours, neighbours of the same style merged. Undefined for
 * languages Opal doesn't have; an error for those not loaded (`loadLanguages`).
 */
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
