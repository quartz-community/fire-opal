// The TextMate mode: Opal's tokens labelled with the TextMate scopes Shiki's grammars give the code,
// coloured by a TextMate theme (a VS Code / Shiki theme's JSON). Languages are TextMate grammars
// (Shiki's, Opal's own and vendored ones), compiled to JavaScript (src/textmate/grammars/, run by
// src/textmate/engine.ts).
//
// Grammars load on demand: `await loadLanguages([...])` imports each language's module (a chunk of
// its own), and those of the languages it embeds; tokenizing is synchronous after that.
import type { Element, ElementContent } from "hast";
import { Emitter, type ScopedToken } from "./emit";
import { GRAMMAR_FORMAT, type GrammarData, Registry, tokenize } from "./engine";
import { ALIASES, BUNDLED, LANGS, LOADERS } from "./grammars/index";
import { Theme, type Style, type TextmateTheme } from "./theme";

export { type ScopedToken } from "./emit";
export { Theme, type Style, type TextmateTheme, type ThemeRule, FontStyle } from "./theme";

/**
 * Names the TextMate mode knows languages by besides Shiki's ids and aliases: Prism's (Obsidian's
 * fence names, so that a fence gets the TextMate mode whenever there is a grammar for its
 * language) and Opal's earlier ones. Shiki's own names win where both have one.
 */
export const OTHER_NAMES: Record<string, string> = {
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

/** Every language's id (those only embedded by others left out), as Shiki's `bundledLanguages`. */
export function allLanguages(): string[] {
  return [...BUNDLED];
}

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
  defaultLanguages.loadedId(host);
  const word = info
    .trim()
    .split(/[\s,:?{]/, 1)[0]!
    .toLowerCase();
  return [...(fences().get(id)?.get(word) ?? [])];
}

/**
 * A language compiled by `fire-opal compile` from a grammar of your own: plain data, given to
 * `loadLanguages`, `createHighlighter({ langs })` or `loadLanguage` wherever a name goes.
 */
export interface CompiledLanguage {
  /** The engine format it was compiled for: a Fire Opal that reads another refuses it. */
  fireOpalGrammar: number;
  /** The fire-opal version that compiled it. */
  compiledWith: string;
  /** Its id, one of its names. */
  id: string;
  /** Its name for people. */
  display?: string;
  /** Its other names. */
  aliases?: readonly string[];
  /** Fire Opal's languages it includes (by id), loaded with it. */
  embedded?: readonly string[];
  /** The grammar, in the engine's format. */
  grammar: GrammarData;
}

/** A language to load: a name, or a module of `fire-opal compile`. */
export type LanguageInput = string | CompiledLanguage;

/**
 * `lang` as a compiled language, checked; an error for a grammar given as JSON (what Shiki takes)
 * and for a module compiled for another engine format.
 */
export function compiledLanguage(lang: object): CompiledLanguage {
  const l = lang as Partial<CompiledLanguage> & { scopeName?: unknown; default?: unknown };
  if (l.default && typeof l.default === "object" && !("fireOpalGrammar" in l))
    return compiledLanguage(l.default);
  if (typeof l.fireOpalGrammar !== "number") {
    throw new Error(
      "fire-opal: a grammar given as JSON can't be loaded: compile it first " +
        "(npx fire-opal compile grammar.tmLanguage.json --out grammar.js) and load the module",
    );
  }
  if (l.fireOpalGrammar !== GRAMMAR_FORMAT)
    throw new Error(
      `fire-opal: the language "${l.id}" was compiled by fire-opal ${l.compiledWith} for grammar ` +
        `format ${l.fireOpalGrammar}; this fire-opal reads format ${GRAMMAR_FORMAT}: compile it again ` +
        `with the fire-opal you run (npx fire-opal compile …)`,
    );
  if (typeof l.id !== "string" || !l.id || !l.grammar || typeof l.grammar.scope !== "string")
    throw new Error("fire-opal: not a compiled language (no id or grammar)");
  return l as CompiledLanguage;
}

/** A language's grammar and those it embeds, theirs first. */
function closure(id: string, out: string[] = []): string[] {
  if (out.includes(id)) return out;
  out.push(id);
  for (const e of LANGS[id]?.[1] ?? []) closure(e, out);
  return out;
}

/**
 * A set of loaded languages: one registry for them all, so that (as in a Shiki highlighter) a
 * grammar's includes of other languages (Markdown's fences) resolve against the languages loaded.
 * The grammars' data (and the regexes compiled from it) are shared between sets; only the
 * linking is a set's own. The module-level functions use one set (`defaultLanguages`);
 * `createHighlighter` makes one per highlighter.
 */
export class Languages {
  private registry = new Registry();
  /** Languages whose grammars (and those they embed) are in the registry. */
  private readonly loaded = new Set<string>();
  private readonly loading = new Map<string, Promise<void>>();
  /** Compiled languages (`fire-opal compile`), by id: their names come before Fire Opal's. */
  private readonly compiled = new Map<string, CompiledLanguage>();
  /** Their names (lower case) and the ids they name. */
  private readonly compiledNames = new Map<string, string>();

  /** `hint(name)`: how to load a language, for the error when it isn't loaded. */
  constructor(private readonly hint: (name: string) => string) {}

  private async loadId(id: string): Promise<void> {
    const ids = closure(id).reverse();
    const [grammars] = await Promise.all([
      Promise.all(ids.map((i) => LOADERS[i]!().then((m): GrammarData => m.default))),
      !fenceData && ids.some((i) => FENCE_HOSTS.has(i)) ? loadFences() : undefined,
    ]);
    for (const g of grammars) this.registry.add(g);
    for (const i of ids) this.loaded.add(i);
  }

  /** A language name's id: a compiled language's, else Fire Opal's (`idOf`). */
  idOf(name: string): string | undefined {
    return this.compiledNames.get(name.toLowerCase()) ?? idOf(name);
  }

  /** Whether this set has a language by that name: Fire Opal's (loaded or not), or a compiled one. */
  has(name: string): boolean {
    return this.idOf(name) !== undefined;
  }

  /**
   * Loads a compiled language, after the languages it embeds. It replaces a compiled language of
   * the same id, and Fire Opal's grammar of the same scope (in this set); its names come before
   * Fire Opal's.
   */
  async loadCompiled(given: object): Promise<string> {
    const lang = compiledLanguage(given);
    await this.loadIds(idsOf(lang.embedded ?? []));
    const prev = this.compiled.get(lang.id);
    if (prev)
      for (const [name, id] of this.compiledNames)
        if (id === lang.id) this.compiledNames.delete(name);
    this.compiled.set(lang.id, lang);
    for (const name of [lang.id, ...(lang.aliases ?? [])])
      this.compiledNames.set(name.toLowerCase(), lang.id);
    this.registry.add(lang.grammar, true);
    this.loaded.add(lang.id);
    return lang.id;
  }

  /** Loads languages: names (any of their names; those Fire Opal doesn't know left out) and compiled ones. */
  async load(langs: Iterable<LanguageInput>): Promise<string[]> {
    const names: string[] = [];
    const objects: object[] = [];
    for (const l of langs) {
      if (typeof l === "string") names.push(l);
      else if (l && typeof l === "object") objects.push(l);
      else throw new Error(`fire-opal: not a language: ${String(l)}`);
    }
    const ids = names
      .map((n) => this.compiledNames.get(n.toLowerCase()))
      .filter((x) => x !== undefined);
    const own = idsOf(names.filter((n) => !this.compiledNames.has(n.toLowerCase())));
    await this.loadIds(own);
    for (const o of objects) ids.push(await this.loadCompiled(o));
    return [...new Set([...own, ...ids])];
  }

  /** Loads languages by id (`idOf`), with the languages they embed. */
  async loadIds(ids: readonly string[]): Promise<void> {
    await Promise.all(
      ids.map((id) => {
        if (this.loaded.has(id)) return;
        let p = this.loading.get(id);
        if (!p) {
          this.loading.set(id, (p = this.loadId(id)));
          p.catch(() => this.loading.delete(id));
        }
        return p;
      }),
    );
  }

  /** Whether a language is loaded (any of its names). */
  isLoaded(name: string): boolean {
    const id = this.idOf(name);
    return id !== undefined && this.loaded.has(id);
  }

  /** The language's id, if it is known; an error if it isn't loaded. */
  loadedId(name: string): string | undefined {
    const id = this.idOf(name);
    if (id !== undefined && !this.loaded.has(id))
      throw new Error(`fire-opal: the language "${name}" isn't loaded: ${this.hint(name)} first`);
    return id;
  }

  /** The ids of the languages loaded (those embedded too), and every other name of theirs. */
  loadedNames(): string[] {
    const names = new Set(this.loaded);
    for (const [alias, id] of [...Object.entries(ALIASES), ...Object.entries(OTHER_NAMES)])
      if (this.loaded.has(id)) names.add(alias);
    for (const name of this.compiledNames.keys()) names.add(name);
    return [...names];
  }

  /** As `scopeTokenizerFor`, for this set's languages. */
  scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
    const id = this.loadedId(name);
    if (id === undefined) return undefined;
    const root = this.compiled.get(id)?.grammar.scope ?? LANGS[id]![0];
    const registry = this.registry;
    return (text) => {
      const out = new Emitter(root);
      tokenize(registry, root, text, out);
      return out.tokens;
    };
  }

  /** Forgets every language (a disposed highlighter's). */
  clear(): void {
    this.registry = new Registry();
    this.loaded.clear();
    this.loading.clear();
    this.compiled.clear();
    this.compiledNames.clear();
  }
}

/** The ids of language names (any alias, any case), each once; names Opal doesn't know left out. */
export function idsOf(names: Iterable<string>): string[] {
  const ids: string[] = [];
  for (const name of names) {
    const id = idOf(name);
    if (id !== undefined && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** The languages the module-level functions use. */
export const defaultLanguages = new Languages((name) => `await loadLanguages(["${name}"])`);

/**
 * Loads languages for the TextMate mode (any of their names; names Opal doesn't know are left out),
 * with the languages they embed (as Shiki does: HTML's JavaScript and CSS, PHP's HTML, …). A
 * language a loaded one can embed but doesn't need (Markdown's fences) is highlighted inside it
 * once it is loaded too. A language compiled by `fire-opal compile` (the module) is loaded too, for
 * the module-level functions. Resolves to the languages' ids.
 */
export async function loadLanguages(names: Iterable<LanguageInput>): Promise<string[]> {
  return defaultLanguages.load(names);
}

/** Whether a language is loaded (any of its names). */
export function isLoaded(name: string): boolean {
  return defaultLanguages.isLoaded(name);
}

/**
 * A tokenizer that gives TextMate scopes: the code's pieces, each with the scope stack Shiki's
 * grammar gives it. Undefined for languages Opal doesn't have; an error for those not loaded
 * (`loadLanguages`).
 */
export function scopeTokenizerFor(name: string): ((text: string) => ScopedToken[]) | undefined {
  return defaultLanguages.scopeTokenizerFor(name);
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
