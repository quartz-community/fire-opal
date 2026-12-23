// A TextMate theme's colours for a scope stack, by vscode-textmate's rules (its `Theme`): a rule's
// selector is a scope, optionally after parent scopes (`meta.function-call string`, `a > b`); for
// each scope of the stack, outermost first, the most specific rule that matches it and whose parent
// scopes match its ancestors sets the colour and font style (a rule that sets neither keeps the
// parent's). A rule for `a.b` also matches `a.b.c`; a more specific scope beats more parent scopes.
// Resolutions are cached, in bounded memory: per scope, in a trie of the stacks seen (a scope's style
// depends only on the scopes up to it, as in vscode-textmate's scope stacks), and per stack string
// for stacks of up to `CACHE_STACK` characters (one lookup for the common case). Both start over
// when full.

/** A TextMate / VS Code / Shiki theme: its `tokenColors` (or Shiki's `settings`) and `colors`. */
export interface TextmateTheme {
  name?: string;
  type?: string;
  colors?: Record<string, string>;
  tokenColors?: ThemeRule[];
  settings?: ThemeRule[];
  fg?: string;
  bg?: string;
  /**
   * Colours to write in place of others (keys in lower case), as Shiki applies them: its
   * normalised themes (`highlighter.getTheme()`) write a colour that isn't hex (`inherit`) as a
   * placeholder (`#00000001`) and map it back here.
   */
  colorReplacements?: Record<string, string>;
}

export interface ThemeRule {
  name?: string;
  scope?: string | string[];
  settings: { foreground?: string; background?: string; fontStyle?: string };
}

/** Font styles, as bits (vscode-textmate's): italic 1, bold 2, underline 4, strikethrough 8. */
export const FontStyle = {
  NotSet: -1,
  None: 0,
  Italic: 1,
  Bold: 2,
  Underline: 4,
  Strikethrough: 8,
} as const;
export type FontStyle = (typeof FontStyle)[keyof typeof FontStyle];

/** What a theme gives a scope stack. */
export interface Style {
  /**
   * `#rrggbb` (or `#rrggbbaa`, `#rgb`), as the theme writes it, lower case (`#rrggbbff` as
   * `#rrggbb`); a colour that isn't hex (`var(--k)`, Shiki's css-variables theme) as written.
   */
  color: string;
  fontStyle: number;
}

interface Rule {
  depth: number;
  /** Parent scopes, innermost first (`>`: the next one is the direct parent). */
  parents: readonly string[];
  fontStyle: number;
  /** "" when not set. */
  foreground: string;
}

class Node {
  readonly children = new Map<string, Node>();
  constructor(
    readonly main: Rule,
    readonly withParents: Rule[],
  ) {}
}

const clone = (r: Rule): Rule => ({ ...r });

function overwrite(r: Rule, depth: number, fontStyle: number, foreground: string): void {
  r.depth = depth;
  if (fontStyle !== FontStyle.NotSet) r.fontStyle = fontStyle;
  if (foreground) r.foreground = foreground;
}

function insert(
  node: Node,
  depth: number,
  scope: string,
  parents: string[] | null,
  fontStyle: number,
  fg: string,
): void {
  while (scope !== "") {
    const dot = scope.indexOf(".");
    const head = dot === -1 ? scope : scope.slice(0, dot);
    scope = dot === -1 ? "" : scope.slice(dot + 1);
    let child = node.children.get(head);
    if (!child) {
      child = new Node(clone(node.main), node.withParents.map(clone));
      node.children.set(head, child);
    }
    node = child;
    depth++;
  }
  if (parents === null) {
    overwrite(node.main, depth, fontStyle, fg);
    return;
  }
  for (const r of node.withParents) {
    if (sameParents(r.parents, parents)) {
      overwrite(r, depth, fontStyle, fg);
      return;
    }
  }
  node.withParents.push({
    depth,
    parents,
    fontStyle: fontStyle === FontStyle.NotSet ? node.main.fontStyle : fontStyle,
    foreground: fg || node.main.foreground,
  });
}

function sameParents(a: readonly string[], b: readonly string[]): boolean {
  return a.length === b.length && a.every((x, i) => x === b[i]);
}

function bySpecificity(a: Rule, b: Rule): number {
  if (a.depth !== b.depth) return b.depth - a.depth;
  let i = 0;
  let j = 0;
  for (;;) {
    if (a.parents[i] === ">") i++;
    if (b.parents[j] === ">") j++;
    if (i >= a.parents.length || j >= b.parents.length) break;
    const d = b.parents[j]!.length - a.parents[i]!.length;
    if (d !== 0) return d;
    i++;
    j++;
  }
  return b.parents.length - a.parents.length;
}

const matches = (scope: string, pattern: string) =>
  scope === pattern || (scope.startsWith(pattern) && scope.charCodeAt(pattern.length) === 46);

/** Whether `parents` (innermost first) match the ancestors `path[0..end)` (outermost first). */
function parentsMatch(path: readonly string[], end: number, parents: readonly string[]): boolean {
  let at = end - 1;
  for (let i = 0; i < parents.length; i++) {
    let pattern = parents[i]!;
    let direct = false;
    if (pattern === ">") {
      if (i === parents.length - 1) return false;
      pattern = parents[++i]!;
      direct = true;
    }
    while (at >= 0 && !matches(path[at]!, pattern)) {
      if (direct) return false;
      at--;
    }
    if (at < 0) return false;
    at--;
  }
  return true;
}

function normalColor(c: string): string {
  c = c.toLowerCase();
  return c.length === 9 && c.endsWith("ff") ? c.slice(0, 7) : c;
}

const HEX = /^#([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i;

type Replacements = Record<string, string> | undefined;

/** A colour's replacement (`colorReplacements`, looked up in lower case, as Shiki does), if any. */
function replaced(c: string, replacements: Replacements): string | undefined {
  const k = c.toLowerCase();
  return replacements && Object.hasOwn(replacements, k) ? replacements[k] : undefined;
}

/**
 * A rule's colour, "" for none: hex colours if valid (vscode-textmate's check), then replaced
 * (`colorReplacements`); anything else as written (Shiki swaps such colours for placeholders
 * around vscode-textmate and back).
 */
function colorOf(c: unknown, replacements: Replacements): string {
  if (typeof c !== "string" || c === "") return "";
  if (!c.startsWith("#")) return c;
  if (!HEX.test(c)) return "";
  return replaced(c, replacements) ?? normalColor(c);
}

/** Shiki's editor colours for a theme that sets none (`normalizeTheme`), by `type`. */
const FALLBACK = {
  light: { fg: "#333333", bg: "#fffffe" },
  dark: { fg: "#bbbbbb", bg: "#1e1e1e" },
};

function fontStyleOf(s: string | undefined): number {
  if (typeof s !== "string") return FontStyle.NotSet;
  let f: number = FontStyle.None;
  for (const part of s.split(" ")) {
    if (part === "italic") f |= FontStyle.Italic;
    else if (part === "bold") f |= FontStyle.Bold;
    else if (part === "underline") f |= FontStyle.Underline;
    else if (part === "strikethrough") f |= FontStyle.Strikethrough;
  }
  return f;
}

/** Stacks the string cache holds (then it starts over). */
const CACHE_SIZE = 16384;
/** Longer stacks aren't in the string cache (real code's are a few hundred characters at most). */
const CACHE_STACK = 512;
/** Stacks the trie holds (then it starts over). */
const TRIE_SIZE = 32768;
/** Scopes the rules cache holds (then it starts over). */
const SCOPE_CACHE_SIZE = 4096;

/** A stack in the trie: its style, and the stacks one scope longer by that scope. */
interface StackNode {
  style: Style;
  children: Map<string, StackNode> | undefined;
}

/**
 * A copy of a scope name that doesn't keep the stack it was cut from alive (V8 keeps a substring
 * of 13 characters or more as a view of its string).
 */
const own = (s: string): string => (s.length < 13 ? s : (" " + s).slice(1));

/** A theme, compiled: `resolve(stack)` gives a space-separated scope stack's style. */
export class Theme {
  readonly foreground: string;
  readonly background: string;
  /** The theme's `type` (`"light"`, `"dark"`, …), `"dark"` if it has none (as Shiki's). */
  readonly type: string;
  private readonly root: Node;
  private readonly defaults: Style;
  private readonly cache = new Map<string, Style>();
  private readonly byScope = new Map<string, Rule[]>();
  private trie!: StackNode;
  private trieSize = 0;

  constructor(theme: TextmateTheme) {
    let raw = theme.settings ?? theme.tokenColors ?? [];
    // the editor colours as Shiki's `normalizeTheme` takes them: `fg` / `bg`, else the first rule
    // without a name or scope, else `editor.foreground` / `editor.background`, else by `type`
    let { fg: editorFg, bg: editorBg } = theme;
    if (!editorFg || !editorBg) {
      const global = raw.find((s) => s && !s.name && !s.scope)?.settings;
      if (global?.foreground) editorFg = global.foreground;
      if (global?.background) editorBg = global.background;
      editorFg ||= theme.colors?.["editor.foreground"];
      editorBg ||= theme.colors?.["editor.background"];
      const fallback = theme.type === "light" ? FALLBACK.light : FALLBACK.dark;
      editorFg ||= fallback.fg;
      editorBg ||= fallback.bg;
    }
    // and as the default rule unless the theme starts with one (as Shiki does)
    if (!(raw[0] && raw[0].settings && !raw[0].scope))
      raw = [{ settings: { foreground: editorFg, background: editorBg } }, ...raw];
    const parsed: Array<{
      scope: string;
      parents: string[] | null;
      index: number;
      fontStyle: number;
      fg: string;
    }> = [];
    raw.forEach((entry, index) => {
      if (!entry || !entry.settings) return;
      const scopes =
        typeof entry.scope === "string"
          ? entry.scope.replace(/^,+|,+$/g, "").split(",")
          : Array.isArray(entry.scope)
            ? entry.scope
            : [""];
      const fg = entry.settings.foreground;
      for (const s of scopes) {
        const segments = s.trim().split(" ");
        const scope = segments[segments.length - 1]!;
        const parents = segments.length > 1 ? segments.slice(0, -1).reverse() : null;
        parsed.push({
          scope,
          parents,
          index,
          fontStyle: fontStyleOf(entry.settings.fontStyle),
          fg: colorOf(fg, theme.colorReplacements),
        });
      }
    });
    parsed.sort((a, b) =>
      a.scope !== b.scope
        ? a.scope < b.scope
          ? -1
          : 1
        : cmpParents(a.parents, b.parents) || a.index - b.index,
    );
    let fontStyle: number = FontStyle.None;
    // vscode-textmate's default colour, then the rules without a scope
    let fg = "#000000";
    let i = 0;
    for (; i < parsed.length && parsed[i]!.scope === ""; i++) {
      const d = parsed[i]!;
      if (d.fontStyle !== FontStyle.NotSet) fontStyle = d.fontStyle;
      if (d.fg) fg = d.fg;
    }
    // (Shiki replaces the editor colours whatever they are)
    const editor = (c: string) =>
      replaced(c, theme.colorReplacements) ?? (colorOf(c, undefined) || c);
    this.type = theme.type || "dark";
    this.foreground = editor(editorFg);
    this.background = editor(editorBg);
    this.defaults = { color: fg, fontStyle };
    this.clearTrie();
    this.root = new Node(
      { depth: 0, parents: [], fontStyle: FontStyle.NotSet, foreground: "" },
      [],
    );
    for (; i < parsed.length; i++) {
      const r = parsed[i]!;
      insert(this.root, 0, r.scope, r.parents, r.fontStyle, r.fg);
    }
  }

  /** The rules for a scope, most specific first (vscode-textmate's `ThemeTrieElement.match`). */
  private rulesFor(scope: string): Rule[] {
    let rules = this.byScope.get(scope);
    if (rules) return rules;
    let node = this.root;
    let rest = scope;
    while (rest !== "") {
      const dot = rest.indexOf(".");
      const child = node.children.get(dot === -1 ? rest : rest.slice(0, dot));
      if (!child) break;
      node = child;
      rest = dot === -1 ? "" : rest.slice(dot + 1);
    }
    rules = [...node.withParents, node.main].sort(bySpecificity);
    if (this.byScope.size >= SCOPE_CACHE_SIZE) this.byScope.clear();
    this.byScope.set(own(scope), rules);
    return rules;
  }

  /** The style of a scope stack: scopes separated by spaces, outermost first. */
  resolve(stack: string): Style {
    let style = this.cache.get(stack);
    if (style) return style;
    style = this.compute(stack);
    if (stack.length <= CACHE_STACK) {
      if (this.cache.size >= CACHE_SIZE) this.cache.clear();
      this.cache.set(stack, style);
    }
    return style;
  }

  // The last stack computed: its scopes, where each ends in it, and its trie node after each. The
  // next stack usually starts with most of it (a scope more or fewer, a sibling), so that only its
  // last few scopes are looked up: deep stacks cost little more than shallow ones.
  private last = "";
  private readonly path: string[] = [];
  private readonly ends: number[] = [];
  private readonly nodes: StackNode[] = [];

  private clearTrie(): void {
    this.trie = { style: this.defaults, children: undefined };
    this.trieSize = 0;
    this.last = "";
    this.path.length = this.ends.length = this.nodes.length = 0;
  }

  private compute(stack: string): Style {
    if (this.trieSize >= TRIE_SIZE) this.clearTrie();
    const { last, path, ends, nodes } = this;
    // how many of the last stack's scopes this one starts with: tried at this stack's last few
    // scope boundaries, where the last stack has one too
    let k = 0;
    for (let b = stack.length, tries = 0; b > 0 && tries < 4; tries++) {
      const n = countTo(ends, b);
      if (
        n > 0 &&
        (b === last.length ? last : last.slice(0, b)) ===
          (b === stack.length ? stack : stack.slice(0, b))
      ) {
        k = n;
        break;
      }
      b = stack.lastIndexOf(" ", b - 1);
    }
    path.length = ends.length = nodes.length = k;
    this.last = stack;
    let node = k > 0 ? nodes[k - 1]! : this.trie;
    for (let from = k > 0 ? ends[k - 1]! + 1 : 0; from <= stack.length;) {
      let end = stack.indexOf(" ", from);
      if (end === -1) end = stack.length;
      const i = path.length;
      const scope = stack.slice(from, end);
      path.push(scope);
      ends.push(end);
      let child = node.children?.get(scope);
      if (child === undefined) {
        let { color, fontStyle } = node.style;
        const rule = this.rulesFor(scope).find((r) => parentsMatch(path, i, r.parents));
        if (rule) {
          if (rule.fontStyle !== FontStyle.NotSet) fontStyle = rule.fontStyle;
          if (rule.foreground) color = rule.foreground;
        }
        child = { style: { color, fontStyle }, children: undefined };
        (node.children ??= new Map()).set(own(scope), child);
        this.trieSize++;
      }
      nodes.push(child);
      node = child;
      from = end + 1;
    }
    return node.style;
  }
}

/** How many of `ends` (ascending) are up to `b`, if one of them is `b`; else 0. */
function countTo(ends: readonly number[], b: number): number {
  let lo = 0;
  let hi = ends.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (ends[mid]! < b) lo = mid + 1;
    else hi = mid;
  }
  return ends[lo] === b ? lo + 1 : 0;
}

function cmpParents(a: string[] | null, b: string[] | null): number {
  if (a === null) return b === null ? 0 : -1;
  if (b === null) return 1;
  if (a.length !== b.length) return a.length - b.length;
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return a[i]! < b[i]! ? -1 : 1;
  }
  return 0;
}
