// TextMate grammars, run as vscode-textmate (Shiki's engine) runs them, on the rule tables that
// scripts/textmate/gen-grammar.ts compiles from Shiki's grammars (src/textmate/grammars/): line by
// line (an empty line isn't tokenized, as in Shiki); at each position the current rule's end, then its
// patterns in order (the leftmost match wins, the first pattern among those matching there; the end
// last for `applyEndPatternLast`), then the injections; begin/end and begin/while rules on a stack;
// captures with their scopes or their own patterns; `\G` (where the last begin ended) and `\A`; an
// end's back references to its begin's captures; vscode-textmate's guards against rules that match
// without advancing. Includes resolve as vscode-textmate resolves them, against the grammars added
// to the registry: other grammars' (`source.css`), their rules (`source.css#rule`), `$base`; a rule
// whose patterns are all missing is left out.
//
// Each regex is tried only where it can match: by the character there (and, at a space, the next
// one that isn't), the one before it, the one after it, and characters (or one of a few) the rest
// of the line must have (in a long line's window, the rest of the window: a set with the line break
// in it is checked there too, the window that ends before the line not having it); a regex is
// compiled when first tried. Where the text a regex can look at (from as many
// characters before the position as its lookbehinds reach, to the line's end) is ASCII, it runs its
// ASCII reading (no `u` flag), else its Unicode reading (only where astral characters are there, for
// regexes whose readings are the same). A list of words (`\b(?:if|else|…)\b`) isn't a regex: the
// word at the position is looked up. What a rule's patterns (with its end) and an injection's
// found on a line is used again from a later position on it (Oniguruma's scanner keeps its search
// results per line the same way): the positions between found nothing, a match further on is the
// match, so a line isn't searched to its end again for each token (one long line stays linear);
// only `\G`, which can match where a search starts, is tried there again. Which injections apply
// to a scope stack is worked out from its parent's (deep nesting stays linear). `\K` moves a
// match's start, the match still found (and ranked) where its search started, as in Oniguruma's
// scanner.
//
// Grammars load lazily, so that languages that embed many others (Ruby's heredocs, PHP, HTML,
// Markdown's fences) cost little when a text doesn't enter them: a grammar module holds its rules
// and regexes as JSON in a string, parsed when a tokenizer first needs one of them; another
// grammar's root or exported rule that has patterns whatever grammars are loaded (the generator
// records which) is included without being read, until the text enters it. Tokenizing stays
// synchronous: the grammars a language may embed must be in the registry before (Shiki's closure,
// manifest.json's `embedded`, as a `loadLanguages` would import them; an import is cheap: the
// module's text), and only those a text reaches are parsed and linked. Which grammars are added
// decides how includes resolve (as in Shiki), never whether they have been read.
//
// Where it isn't Shiki: lines over LONG_LINE characters are matched in windows (lookarounds see
// WINDOW_BACK / WINDOW_AHEAD characters around the position: linear time; at the line's start the
// whole line, where a `^…$` regex would fail on a window by every split); scope stacks stop growing
// past MAX_SCOPES characters (and are dropped between calls past KEPT_SCOPES in all); a regex
// Oniguruma gives up on (its backtracking limit) still matches here; what
// src/compile/onig-to-js.ts lists for the regexes.
import type { Emitter } from "./emit";

/** A pattern: a rule of the grammar, another grammar's (`scope`, `scope#rule`) or `$base`; -1 missing. */
type Ref = number | string;
/** A capture: JS group, scope name, content name, patterns (an include-only rule; -1 for none). */
type CapRow = readonly [number, string, string, number];
type RuleRow =
  | readonly [0, number, string, readonly CapRow[] | 0]
  | readonly [
      1 | 2,
      number,
      string,
      readonly CapRow[] | 0,
      number,
      readonly CapRow[] | 0,
      readonly Ref[],
      string?,
      number?,
    ]
  | readonly [3, readonly Ref[]];
/**
 * Source, flags, first characters (away from / at a line's start), past spaces, before, characters
 * needed, literal, second characters, a list of words (JSON, see KwSpec: the source is then empty).
 */
type RegexRow = readonly string[];

/** A guard of a list of words: the character before / after is (`neg`: isn't) one of a set. */
type KwGuardRow = [neg: 0 | 1, bits: string, other: string];
/** A regex that is a list of words between guards (src/compile/onig-to-js.ts's Keywords). */
interface KwSpec {
  pre: string;
  preOpt: 0 | 1;
  preCap: number;
  before: KwGuardRow[];
  alts: string[];
  fold: number[];
  irr: Array<[number, string, string]>;
  ci: 0 | 1;
  cap: number;
  after: KwGuardRow[];
  run: number;
  groups: number;
}
/** A guard, decoded: ASCII characters by bit, others by a class (compiled when first needed). */
interface KwGuard {
  neg: boolean;
  bits: Uint8Array;
  other: string;
  flags: string;
  re: RegExp | undefined;
}
interface Kw {
  spec: KwSpec;
  before: KwGuard[];
  after: KwGuard[];
  run: KwGuard;
  /** Each word's alternative (the first it is in): as it is, and case-insensitive (lower case). */
  words: Map<string, number> | undefined;
  folded: Map<string, number> | undefined;
  /** The words' lengths (bit n: some word has n characters; bit 31: 31 or more), the longest. */
  lengths: number;
  longest: number;
  /** The alternatives that are regexes of their own: alternative, regex. */
  irr: Array<[number, Re]>;
}
function kwGuard([neg, bits, other]: KwGuardRow, ci: boolean): KwGuard {
  const b = new Uint8Array(128);
  for (let k = 0; k < 128; k++) b[k] = (parseInt(bits[k >> 2]!, 16) >> (k & 3)) & 1;
  return { neg: neg === 1, bits: b, other, flags: ci ? "iu" : "u", re: undefined };
}
/**
 * Oniguruma's word characters (`\w`; src/compile/onig-to-js.ts's WORD_U), compiled when first
 * needed (a literal is checked when the module loads: Alphabetic's set costs the import ~0.2 ms).
 */
let wordRe: RegExp | undefined;
const isWordCp = (c: number): boolean =>
  c < 0
    ? false
    : c < 128
      ? (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95
      : (wordRe ??= new RegExp("^" + W + "$", "u")).test(String.fromCodePoint(c));

/** Whether a regex's tests of one character at its start (Re.lead) pass at `q`. */
function leadPasses(lead: Array<[number, KwGuard]>, line: string, q: number): boolean {
  for (let k = 0; k < lead.length; k++) {
    const [kind, g] = lead[k]!;
    if (kind === 0) {
      if (inGuard(g, codePointBefore(line, q)) === g.neg) return false;
    } else if (kind === 1) {
      if (inGuard(g, codePointAt(line, q)) === g.neg) return false;
    } else {
      const b = isWordCp(codePointBefore(line, q)) !== isWordCp(codePointAt(line, q));
      if (b !== (kind === 2)) return false;
    }
  }
  return true;
}

/** Whether a code point (-1: none, the text's start or end) is in a guard's set. */
function inGuard(g: KwGuard, c: number): boolean {
  if (c < 0) return false;
  if (c < 128) return g.bits[c] === 1;
  if (!g.other) return false;
  g.re ??= new RegExp("^" + g.other + "$", g.flags);
  return g.re.test(String.fromCodePoint(c));
}
function codePointBefore(line: string, p: number): number {
  if (p <= 0) return -1;
  const c = line.charCodeAt(p - 1);
  if (c >= 0xdc00 && c <= 0xdfff && p >= 2) {
    const h = line.charCodeAt(p - 2);
    if (h >= 0xd800 && h <= 0xdbff) return (h - 0xd800) * 0x400 + (c - 0xdc00) + 0x10000;
  }
  return c;
}
const codePointAt = (line: string, p: number): number =>
  p < line.length ? line.codePointAt(p)! : -1;
/** Case-insensitive (the `i` and `u` flags): ASCII letters, the Kelvin sign and long s. */
function foldWord(w: string, ks: boolean): string {
  let out = "";
  for (let k = 0; k < w.length; k++) {
    const c = w.charCodeAt(k);
    if (c < 128) out += c >= 65 && c <= 90 ? String.fromCharCode(c + 32) : w[k];
    else if (ks && c === 0x212a) out += "k";
    else if (ks && c === 0x17f) out += "s";
    else out += w[k];
  }
  return out;
}

/**
 * The version of GrammarData's format (with RuleRow and RegexRow, and what src/compile/ writes in
 * them). A module compiled by `fire-opal compile` records it, and one compiled for another version
 * is refused. Change it whenever the engine reads a grammar differently (test/compile.test.ts pins
 * a compiled grammar to catch that).
 */
export const GRAMMAR_FORMAT = 1;

/** A grammar as gen-grammar.ts writes it. */
export interface GrammarData {
  name: string;
  scope: string;
  /** Languages (grammar names) it embeds: Shiki loads them with it. */
  embedded?: readonly string[];
  /** Languages it embeds if they are loaded too (Markdown's fences). */
  embeddedLazy?: readonly string[];
  injections?: ReadonlyArray<readonly [string, number]>;
  injectTo?: readonly string[];
  injectionSelector?: string;
  /** Repository rules other grammars include. */
  exports?: Readonly<Record<string, number>>;
  /**
   * The root's and exports' kinds (+4: it has patterns whatever grammars are loaded): other
   * grammars include them without reading the rules (see `body`).
   */
  heads?: Readonly<Record<string, number>>;
  /**
   * The rules and regexes, as JSON (`[rules, regexes]`): parsed when a tokenizer first needs one of
   * them (an embedded grammar a text never enters costs its module's import only).
   */
  body?: string;
  rules?: readonly RuleRow[];
  regexes?: readonly RegexRow[];
}

/** A grammar's rules and regexes (its body parsed when first needed). */
function bodyOf(g: GrammarData): { rules: readonly RuleRow[]; regexes: readonly RegexRow[] } {
  if (g.rules === undefined) {
    const [rules, regexes] = JSON.parse(g.body!) as [RuleRow[], RegexRow[]];
    g.rules = rules;
    g.regexes = regexes;
  }
  return g as { rules: readonly RuleRow[]; regexes: readonly RegexRow[] };
}

// ------------------------------------------------------------------------------------------------
// regexes

/** Buckets: 0–127 an ASCII character, 128 any other, 129 the text's end. */
const OTHER = 128;
const END = 129;

/** Decoded sets by their encoding: grammars repeat theirs. */
const decoded = new Map<string, Uint8Array>();
function decodeBits(s: string | undefined): Uint8Array | undefined {
  if (!s) return undefined;
  let b = decoded.get(s);
  if (b) return b;
  decoded.set(s, (b = new Uint8Array(130)));
  for (let k = 0; k < s.length; k++) {
    const v = parseInt(s[k]!, 16);
    for (let j = 0; j < 4 && k * 4 + j < 130; j++) b[k * 4 + j] = (v >> j) & 1;
  }
  return b;
}

class Re {
  readonly g: boolean;
  readonly a: boolean;
  readonly ci: boolean;
  first: Uint8Array | undefined;
  firstAtStart: Uint8Array | undefined;
  readonly ws: Uint8Array | undefined;
  readonly prev: Uint8Array | undefined;
  readonly req: string;
  readonly reqSets: string[];
  /** A set with a line break in it, one of which a match has (checked in a long line's windows). */
  readonly nl: string | undefined;
  readonly lit: string | undefined;
  /** The characters a match's second character can be. */
  readonly second: Uint8Array | undefined;
  /** A list of words, looked up (no regex). */
  readonly kw: Kw | undefined;
  /**
   * Tests of one character at its start, left out of its source: the one before (0) or at (1) the
   * position in a set (or not); `\b` (2), `\B` (3).
   */
  readonly lead: Array<[number, KwGuard]> | undefined;
  /** Captures needed (the `d` flag): set with `indices()`. */
  d = false;
  /** `\K`: the (empty) groups where the match is to start, the last that took part. */
  readonly keep: number[] | undefined;
  /** How many characters before where it starts it can look at (Infinity: any number). */
  readonly lb: number;
  /** Its readings are the same source, and mean the same but for astral characters (no `i` flag). */
  readonly inv: boolean;
  /** Compiled variants: by Unicode (4), `\G` allowed (2), `\A` allowed (1). */
  readonly v: Array<RegExp | undefined> = new Array(8);
  /** An end with a begin's captured text in it: compiled for itself (not kept in `compiled`). */
  local = false;
  constructor(
    readonly src: string,
    flags: string,
    first?: string,
    firstAtStart?: string,
    ws?: string,
    prev?: string,
    req?: string,
    lit?: string,
    second?: string,
    kw?: string,
    lead?: string,
  ) {
    this.g = flags.includes("G");
    this.a = flags.includes("A");
    this.ci = flags.includes("i");
    const lb = flags.indexOf("<");
    this.lb = lb < 0 ? 0 : flags[lb + 1] === "*" ? Infinity : parseInt(flags.slice(lb + 1), 10);
    const keep = /K([\d.]+)/.exec(flags);
    if (keep) {
      this.keep = keep[1]!.split(".").map(Number);
      this.d = true;
    }
    this.inv = !this.ci && !/[\uE000\uE005-\uE014]|\\[pP]\{|\\u\{/.test(src);
    this.first = decodeBits(first);
    this.firstAtStart = decodeBits(firstAtStart);
    this.ws = decodeBits(ws);
    this.prev = decodeBits(prev);
    // (then, each after U+0000, sets of characters it has one of; after U+E200, one with a line
    // break in it)
    const [need, nl] = (req ?? "").split("\uE200");
    this.nl = nl || undefined;
    const parts = need!.split("\0");
    this.req = parts[0]!;
    this.reqSets = parts.slice(1);
    this.lit = lit || undefined;
    this.second = decodeBits(second);
    if (lead)
      this.lead = (JSON.parse(lead) as Array<[number, 0 | 1, string, string]>).map(
        ([kind, neg, bits, other]) => [kind, kwGuard([neg, bits, other], this.ci)],
      );
    if (kw) {
      const spec: KwSpec = JSON.parse(kw);
      const ci = spec.ci === 1;
      const after = spec.after.map((g) => kwGuard(g, ci));
      this.kw = {
        spec,
        before: spec.before.map((g) => kwGuard(g, ci)),
        after,
        run: after[spec.run]!,
        words: undefined,
        folded: undefined,
        lengths: 0,
        longest: 0,
        irr: spec.irr.map(([k, src, first]) => [
          k,
          new Re(src, (ci ? "i" : "") + "<*", first, first),
        ]),
      };
    }
  }
  get(variant: number): RegExp {
    return (this.v[variant] ??= compile(this, variant));
  }
  /**
   * Captures' indices are needed: the variants compiled without them are dropped (a rule that
   * needs them can be read after its regex, shared with one that doesn't, has run).
   */
  indices(): void {
    if (this.d) return;
    this.d = true;
    this.v.fill(undefined);
  }
}

/** Regexes by flags and source: grammars repeat theirs. */
const compiled = new Map<string, RegExp>();
const READING = /\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g;
const W = "[\\p{Alpha}\\p{M}\\p{Nd}\\p{Pc}\\xB2\\xB3\\xB9\\xBC-\\xBE]";
/** Common pairs of readings, U+E005 on (as src/compile/onig-to-js.ts writes them). */
const READINGS: ReadonlyArray<readonly [string, string]> = [
  ["\\b", `(?:(?<=${W})(?!${W})|(?<!${W})(?=${W}))`],
  ["\\B", `(?:(?<=${W})(?=${W})|(?<!${W})(?!${W}))`],
  ["\\b", `(?<!${W})`],
  ["\\b", `(?<=${W})`],
  ["\\b", `(?!${W})`],
  ["\\b", `(?=${W})`],
  ["\\B", `(?!(?<!${W}))`],
  ["\\B", `(?!(?<=${W}))`],
  ["\\B", `(?!(?!${W}))`],
  ["\\B", `(?!(?=${W}))`],
  ["\\w", W],
  ["\\W", "[^\\p{Alpha}\\p{M}\\p{Nd}\\p{Pc}\\xB2\\xB3\\xB9\\xBC-\\xBE]"],
  ["\\s", "\\p{White_Space}"],
  ["\\S", "\\P{White_Space}"],
  ["\\d", "\\p{Nd}"],
  ["\\D", "\\P{Nd}"],
];
function compile(re: Re, variant: number): RegExp {
  const unicode = variant >= 4;
  let src = re.src.includes("\uE000") ? re.src.replace(READING, unicode ? "$2" : "$1") : re.src;
  src = src.replace(
    /[\uE005-\uE014]/g,
    (c) => READINGS[c.charCodeAt(0) - 0xe005]![unicode ? 1 : 0]!,
  );
  // (where they can't match, vscode-textmate has U+FFFF in their place)
  if (re.g) src = src.replace(/\uE003/g, variant & 2 ? "(?:)" : "\\uffff");
  if (re.a) src = src.replace(/\uE004/g, variant & 1 ? "(?<![\\s\\S])" : "\\uffff");
  const flags = "y" + (re.d ? "d" : "") + (re.ci ? "i" : "") + (unicode ? "u" : "");
  if (re.local) return new RegExp(src, flags);
  const key = flags + "/" + src;
  let r = compiled.get(key);
  if (!r) compiled.set(key, (r = new RegExp(src, flags)));
  return r;
}

/** Captured text as regex source matching it literally (both letters' cases: case-insensitive). */
function literalSource(text: string, ci: boolean): string {
  let s = "";
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const ch = text[i]!;
    if ((c >= 48 && c <= 57) || c === 95) s += ch;
    else if ((c >= 65 && c <= 90) || (c >= 97 && c <= 122))
      s += ci ? "[" + ch.toLowerCase() + ch.toUpperCase() + "]" : ch;
    else s += "\\u" + c.toString(16).padStart(4, "0");
  }
  return s;
}

// ------------------------------------------------------------------------------------------------
// rules, linked against the grammars loaded

const enum Kind {
  Match = 0,
  BeginEnd = 1,
  BeginWhile = 2,
  IncludeOnly = 3,
}

interface Cap {
  group: number;
  name: string;
  content: string;
  rule: Rule | undefined;
}

interface Rule {
  kind: Kind;
  grammar: GrammarData;
  id: number;
  head: Re | undefined;
  name: string;
  caps: Cap[] | undefined;
  end: Re | undefined;
  endCaps: Cap[] | undefined;
  endLast: boolean;
  content: string;
  /** An end with the begin's captures in it: resolved per begin match. */
  endRefs: boolean;
  refs: readonly Ref[] | undefined;
  /** Patterns, resolved (missing ones and rules with only missing patterns left out). */
  pats: Rule[] | undefined;
  resolving: boolean;
  missing: boolean;
  /** The match / begin rules its patterns come to (include-only rules flattened). */
  flat: Rule[] | undefined;
  /** Per bucket key (see `keyAt`): the flat rules that can match there. */
  cands: Array<Rule[] | undefined> | undefined;
  /** Another grammar's rule, included but not read yet (its kind known, and that it has patterns). */
  stub: boolean;
  /** What its patterns (with an end) and as an injection matched on a line, per scan depth (see Memo). */
  memo: Memo[] | undefined;
  injMemo: Memo[] | undefined;
}

/** A grammar's regexes, shared by every base grammar that links it. */
const regexesOf = new WeakMap<GrammarData, Array<Re | undefined>>();
function regexOf(g: GrammarData, id: number): Re {
  let list = regexesOf.get(g);
  if (!list) regexesOf.set(g, (list = new Array(bodyOf(g).regexes.length)));
  let re = list[id];
  if (!re) {
    const r = bodyOf(g).regexes[id]!;
    list[id] = re = new Re(r[0]!, r[1]!, r[2], r[3], r[4], r[5], r[6], r[7], r[8], r[9], r[10]);
  }
  return re;
}

/**
 * Injections: when they apply (by how far each of the grammar's scope paths has matched the scopes,
 * see Scopes.paths), priority (-1 `L:`, 1 `R:`), patterns.
 */
interface Injection {
  matches: (paths: Int32Array) => boolean;
  priority: number;
  rule: Rule;
}

/** The grammars a tokenizer can use: those added (and so includable). */
export class Registry {
  private readonly grammars = new Map<string, GrammarData>();
  /** Scopes of the grammars injected into a scope (`injectTo`), in the order added. */
  private readonly injectors = new Map<string, string[]>();
  private readonly linked = new Map<string, Linked>();

  constructor(grammars: Iterable<GrammarData> = []) {
    for (const g of grammars) this.add(g);
  }

  /** Adds a grammar; one of a scope already added is kept, unless `replace`. */
  add(g: GrammarData, replace = false): void {
    const prev = this.grammars.get(g.scope);
    if (prev === g || (prev && !replace)) return;
    if (prev)
      for (const to of prev.injectTo ?? []) {
        const list = this.injectors.get(to)!;
        list.splice(list.indexOf(prev.scope), 1);
      }
    this.grammars.set(g.scope, g);
    for (const to of g.injectTo ?? []) {
      let list = this.injectors.get(to);
      if (!list) this.injectors.set(to, (list = []));
      if (!list.includes(g.scope)) list.push(g.scope);
    }
    // includes resolve anew
    this.linked.clear();
  }

  get(scope: string): GrammarData | undefined {
    return this.grammars.get(scope);
  }

  /** Grammars injected into a scope: those for it and for each of its prefixes (Shiki's). */
  injectionsFor(scope: string): GrammarData[] {
    const out: GrammarData[] = [];
    const parts = scope.split(".");
    for (let i = 1; i <= parts.length; i++)
      for (const s of this.injectors.get(parts.slice(0, i).join(".")) ?? []) {
        const g = this.grammars.get(s);
        if (g) out.push(g);
      }
    return out;
  }

  /** The grammar of `scope` with its includes resolved (undefined if it isn't added). */
  linkedFor(scope: string): Linked | undefined {
    let l = this.linked.get(scope);
    if (!l) {
      const g = this.grammars.get(scope);
      if (!g) return undefined;
      this.linked.set(scope, (l = new Linked(this, g)));
    }
    return l;
  }
}

/** A base grammar with its includes resolved (per registry state). */
export class Linked {
  private readonly rules = new Map<GrammarData, Array<Rule | undefined>>();
  readonly root: Rule;
  readonly injections: Injection[] = [];
  /** The scope paths (`a b c`) the injections' selectors test the scopes with. */
  readonly paths: string[][] = [];
  /** Resolved ends with back references, by rule and source (the last ENDS_KEPT used). */
  readonly ends = new Map<string, Re>();

  constructor(
    private readonly registry: Registry,
    readonly base: GrammarData,
  ) {
    this.root = this.rule(base, 0);
    const add = (selector: string, rule: Rule) => {
      for (const m of selectors(selector, this.paths)) this.injections.push({ ...m, rule });
    };
    for (const [sel, id] of base.injections ?? []) add(sel, this.rule(base, id));
    for (const g of registry.injectionsFor(base.scope))
      if (g.injectionSelector) add(g.injectionSelector, this.rule(g, 0));
    this.injections.sort((a, b) => a.priority - b.priority);
  }

  /** A rule of a grammar (`stub`: another grammar's root or export that has patterns, not read yet). */
  rule(g: GrammarData, id: number, stub = false): Rule {
    let list = this.rules.get(g);
    if (!list) this.rules.set(g, (list = []));
    let r = list[id];
    if (r) {
      if (r.stub && !stub) this.read(r);
      return r;
    }
    r = {
      kind: stub ? g.heads![id]! & 3 : bodyOf(g).rules[id]![0],
      grammar: g,
      id,
      head: undefined,
      name: "",
      caps: undefined,
      end: undefined,
      endCaps: undefined,
      endLast: false,
      content: "",
      endRefs: false,
      refs: undefined,
      pats: undefined,
      resolving: false,
      missing: false,
      flat: undefined,
      cands: undefined,
      stub,
      memo: undefined,
      injMemo: undefined,
    };
    list[id] = r;
    if (!stub) this.read(r);
    return r;
  }

  /** A rule's row read. */
  private read(r: Rule): void {
    r.stub = false;
    const g = r.grammar;
    const row = bodyOf(g).rules[r.id]!;
    if (row[0] === Kind.IncludeOnly) {
      r.refs = row[1];
      return;
    }
    r.head = regexOf(g, row[1]);
    r.name = row[2];
    r.caps = this.caps(g, row[3]);
    if (r.caps || r.name.includes("$")) r.head.indices();
    if (row[0] !== Kind.Match) {
      r.end = regexOf(g, row[4]);
      r.endCaps = this.caps(g, row[5]);
      if (r.endCaps) r.end.indices();
      r.refs = row[6];
      r.content = row[7] ?? "";
      r.endLast = row[8] === 1;
      r.endRefs = /[\uE100-\uE1FF]/.test(r.end.src);
      if (r.content.includes("$")) r.head.indices();
    }
  }

  private caps(g: GrammarData, rows: readonly CapRow[] | 0): Cap[] | undefined {
    if (!rows) return undefined;
    const out: Cap[] = [];
    for (const [group, name, content, pats] of rows) {
      out[group] = { group, name, content, rule: pats >= 0 ? this.rule(g, pats) : undefined };
    }
    return out;
  }

  private resolve(g: GrammarData, ref: Ref): Rule | undefined {
    if (typeof ref === "number") return ref < 0 ? undefined : this.rule(g, ref);
    if (ref === "$base") return this.root;
    const hash = ref.indexOf("#");
    const target = this.registry.get(hash < 0 ? ref : ref.slice(0, hash));
    if (!target) return undefined;
    const id = hash < 0 ? 0 : target.exports?.[ref.slice(hash + 1)];
    if (id === undefined) return undefined;
    // (one that has patterns whatever grammars are loaded: read when entered)
    return this.rule(target, id, (target.heads?.[id] ?? 0) >= 4);
  }

  /** A rule's patterns (vscode-textmate's _compilePatterns). */
  patterns(r: Rule): Rule[] {
    if (r.pats) return r.pats;
    if (r.stub) this.read(r);
    const pats: Rule[] = [];
    r.pats = pats;
    r.resolving = true;
    for (const ref of r.refs ?? []) {
      const t = this.resolve(r.grammar, ref);
      if (!t) continue;
      if (t.kind !== Kind.Match && !t.resolving && !t.stub) {
        this.patterns(t);
        // a rule whose patterns are all missing is left out
        if (t.missing && t.pats!.length === 0) continue;
      }
      pats.push(t);
    }
    r.missing = pats.length !== (r.refs?.length ?? 0);
    r.resolving = false;
    return pats;
  }

  /** The match and begin rules a rule's patterns come to, in order. */
  flat(r: Rule): Rule[] {
    if (r.flat) return r.flat;
    const out: Rule[] = [];
    const visiting = new Set<Rule>();
    const walk = (x: Rule) => {
      for (const p of this.patterns(x)) {
        if (p.kind !== Kind.IncludeOnly) {
          if (p.stub) this.read(p);
          if (!out.includes(p)) out.push(p);
        } else if (!visiting.has(p)) {
          visiting.add(p);
          walk(p);
          visiting.delete(p);
        }
      }
    };
    walk(r);
    return (r.flat = out);
  }

  /** The rules that can match at a bucket key. */
  candidates(r: Rule, key: number): Rule[] {
    const cands = (r.cands ??= new Array(KEYS));
    let c = cands[key];
    if (!c) {
      c = [];
      for (const p of this.flat(r)) if (fitsKey(p.head!, key)) c.push(p);
      cands[key] = c;
    }
    return c;
  }

  /** An end with back references: the begin's captured text in it. */
  resolveEnd(rule: Rule, m: RegExpExecArray): Re {
    const end = rule.end!;
    let first = "";
    const src = end.src.replace(/[\uE100-\uE1FF]/g, (p, at: number) => {
      const c = p.charCodeAt(0) - 0xe100;
      const ci = c >= 0x40;
      const text = m[ci ? c - 0x40 : c] ?? "";
      if (at === 0) first = text;
      return literalSource(text, ci);
    });
    const key = rule.grammar.scope + "\0" + rule.id + "\0" + src;
    let re = this.ends.get(key);
    if (re) {
      // (the last used, last)
      this.ends.delete(key);
      this.ends.set(key, re);
      if (end.d) re.indices();
    } else {
      re = new Re(
        src,
        (end.g ? "G" : "") +
          (end.a ? "A" : "") +
          (end.ci ? "i" : "") +
          (end.keep ? "K" + end.keep.join(".") : "") +
          (end.lb === Infinity ? "<*" : "<" + end.lb),
      );
      re.d = end.d;
      re.local = true;
      if (first && startsEvery(src)) {
        // it starts with that text (every alternative of it)
        const b = new Uint8Array(130);
        const set = (ch: string) => {
          const k = ch.charCodeAt(0);
          b[k < 128 ? k : OTHER] = 1;
        };
        set(first);
        set(first[0]!.toLowerCase());
        set(first[0]!.toUpperCase());
        re.first = re.firstAtStart = b;
      }
      this.ends.set(key, re);
      if (this.ends.size > ENDS_KEPT) this.ends.delete(this.ends.keys().next().value!);
    }
    return re;
  }
}

/** How many resolved ends a grammar keeps (each distinct heredoc delimiter is one). */
const ENDS_KEPT = 256;

/**
 * Whether a source's first item (its first character, a back reference's text) starts every match:
 * no `|` outside groups, and no quantifier after it.
 */
function startsEvery(src: string): boolean {
  // (its first item: `\uXXXX`, `[aA]` case-insensitive, or a character)
  const first = /^(?:\\u[0-9a-f]{4}|\[[^\]]*\]|.)/su.exec(src)![0].length;
  if (/[?*{+]/.test(src[first] ?? "")) return false;
  let depth = 0;
  for (let k = 0; k < src.length; k++) {
    const c = src[k];
    if (c === "\\") k++;
    else if (c === "[") {
      for (k++; k < src.length && src[k] !== "]"; k++) if (src[k] === "\\") k++;
    } else if (c === "(") depth++;
    else if (c === ")") depth--;
    else if (c === "|" && depth === 0) return false;
  }
  return true;
}

// ------------------------------------------------------------------------------------------------
// scope selectors (vscode-textmate's matcher), for injections

function selectors(
  selector: string,
  paths: string[][],
): Array<{ matches: (s: Int32Array) => boolean; priority: number }> {
  const tokens = selector.match(/([LR]:|[\w.:][\w.:-]*|[,|\-()])/g) ?? [];
  let i = 0;
  let token: string | undefined = tokens[i++];
  const next = () => (token = tokens[i++]);
  const isIdent = (t: string | undefined) => !!t && /[\w.:]+/.test(t);
  type M = (s: Int32Array) => boolean;
  const operand = (): M | undefined => {
    if (token === "-") {
      next();
      const neg = operand();
      return (s) => !!neg && !neg(s);
    }
    if (token === "(") {
      next();
      const inner = inner_();
      // (`token` moved on in inner_)
      if ((token as string | undefined) === ")") next();
      return inner;
    }
    if (isIdent(token)) {
      const ids: string[] = [];
      do {
        ids.push(token!);
        next();
      } while (isIdent(token));
      // (a path matches when all of it has: see Scopes.paths)
      const k = paths.push(ids) - 1;
      const n = ids.length;
      return (s) => s[k] === n;
    }
    return undefined;
  };
  const conjunction = (): M => {
    const ms: M[] = [];
    for (let m = operand(); m; m = operand()) ms.push(m);
    return (s) => ms.every((m) => m(s));
  };
  const inner_ = (): M => {
    const ms: M[] = [];
    let m = conjunction();
    for (;;) {
      ms.push(m);
      if (token === "|" || token === ",") {
        do next();
        while (token === "|" || token === ",");
      } else break;
      m = conjunction();
    }
    return (s) => ms.some((x) => x(s));
  };
  const out: Array<{ matches: M; priority: number }> = [];
  while (token !== undefined) {
    let priority = 0;
    if (token.length === 2 && token[1] === ":") {
      priority = token[0] === "R" ? 1 : token[0] === "L" ? -1 : 0;
      next();
    }
    out.push({ matches: conjunction(), priority });
    if (token !== ",") break;
    next();
  }
  return out;
}

/** Whether a scope is `id` or in it (`id.…`). */
const scopeIn = (s: string, id: string): boolean =>
  s === id || (s.length > id.length && s.startsWith(id) && s[id.length] === ".");

/**
 * How far each path has matched a scope stack: vscode-textmate's nameMatcher finds a path's
 * identifiers in the stack in order, each at the first scope from the last one's on, and that
 * greedy search goes on from where the parent stack's left off. So a stack's counts are its
 * parent's, moved on by the scopes it adds (each stack's once: deep nesting stays linear).
 */
function advancePaths(from: Int32Array | undefined, names: string, paths: string[][]): Int32Array {
  const st = from ? from.slice() : new Int32Array(paths.length);
  for (const name of names.split(" "))
    for (let k = 0; k < paths.length; k++) {
      const ids = paths[k]!;
      const at = st[k]!;
      if (at < ids.length && scopeIn(name, ids[at]!)) st[k] = at + 1;
    }
  return st;
}

// ------------------------------------------------------------------------------------------------
// where a regex can match

/**
 * Bucket keys: 0–259 a character's bucket (+130 at the text's start); from 260, a space character
 * (by SPACE_INDEX, 260 each) and the bucket of the next character that isn't one (+130 at the start).
 */
const KEYS = 260 + 6 * 260;
const SPACE_INDEX = new Int8Array(128).fill(-1);
[9, 10, 11, 12, 13, 32].forEach((c, k) => (SPACE_INDEX[c] = k));
const SPACE_CODES = [9, 10, 11, 12, 13, 32];

function fitsKey(re: Re, key: number): boolean {
  if (key < 260) {
    const f = key >= 130 ? re.firstAtStart : re.first;
    return f === undefined || f[key % 130] === 1;
  }
  const k = key - 260;
  const c = SPACE_CODES[(k / 260) | 0]!;
  const r = k % 260;
  const f = r >= 130 ? re.firstAtStart : re.first;
  if (f !== undefined && f[c] !== 1) return false;
  return re.ws === undefined || re.ws[r % 130] === 1;
}

// ------------------------------------------------------------------------------------------------
// scope stacks

/** Past this many characters a scope stack stops growing (deep nesting stays linear). */
const MAX_SCOPES = 32_000;

/**
 * The stacks are kept from one tokenize call to the next (built once, with what they cache) up to
 * this many characters in all: past it, a call ends by dropping them all (deep or many distinct
 * stacks don't stay in memory: a long-running process stays bounded; a 200k-character text in
 * each of the 17 main languages builds about 11M).
 */
const KEPT_SCOPES = 16_000_000;
/** The characters of the stacks built since they were last dropped. */
let scopeChars = 0;

/** A scope stack (the root's included), built once per distinct stack. */
class Scopes {
  private kids: Map<string, Scopes> | undefined;
  /**
   * For injections (per base grammar): how far each of its scope paths has matched this stack
   * (see advancePaths), and which injections apply.
   */
  pathsFor: Linked | undefined;
  paths: Int32Array | undefined;
  injFor: Linked | undefined;
  inj: Injection[] | undefined;
  /** `parent`: the stack it was pushed on (undefined: a root); `added`: the name pushed. */
  constructor(
    readonly s: string,
    readonly parent?: Scopes,
    readonly added: string = s,
  ) {}
  push(name: string): Scopes {
    if (!name || this.s.length > MAX_SCOPES) return this;
    this.kids ??= new Map();
    let k = this.kids.get(name);
    if (k === undefined) {
      this.kids.set(name, (k = new Scopes(this.s + " " + name, this, name)));
      scopeChars += k.s.length;
    }
    return k;
  }
  /** The injections of a base grammar that apply to this stack. */
  injections(linked: Linked): Injection[] {
    if (this.injFor !== linked) {
      const st = this.pathsOf(linked);
      this.inj = linked.injections.filter((i) => i.matches(st));
      this.injFor = linked;
    }
    return this.inj!;
  }
  private pathsOf(linked: Linked): Int32Array {
    if (this.pathsFor === linked) return this.paths!;
    // from the nearest stack below with its counts (no recursion: stacks can be deep)
    const chain: Scopes[] = [];
    let n: Scopes | undefined = this;
    for (; n && n.pathsFor !== linked; n = n.parent) chain.push(n);
    let st = n?.paths;
    for (let k = chain.length - 1; k >= 0; k--) {
      const c = chain[k]!;
      st = advancePaths(st, c.added, linked.paths);
      c.paths = st;
      c.pathsFor = linked;
    }
    return st!;
  }
}
const roots = new Map<string, Scopes>();
function dropScopes(): void {
  if (scopeChars <= KEPT_SCOPES) return;
  roots.clear();
  scopeChars = 0;
}

/** `$1` / `${1:/downcase}` in a scope name: the captured text (leading dots dropped). */
function substitute(name: string, line: string, m: RegExpExecArray): string {
  return name.replace(/\$(\d+)|\$\{(\d+):\/(downcase|upcase)\}/g, (_, a, b, how) => {
    const r = m.indices?.[Number(a ?? b)];
    if (!r) return "";
    let t = line.slice(r[0], r[1]);
    while (t.charCodeAt(0) === 0x2e) t = t.slice(1);
    return how === "downcase" ? t.toLowerCase() : how === "upcase" ? t.toUpperCase() : t;
  });
}
const nameOf = (name: string, line: string, m: RegExpExecArray) =>
  name.includes("$") ? substitute(name, line, m) : name;

// ------------------------------------------------------------------------------------------------
// the tokenizer

interface Frame {
  parent: Frame | undefined;
  rule: Rule;
  /** Where the scan that pushed it started, the anchor (`\G`) then, on line `line` only. */
  line: number;
  enterPos: number;
  anchorPos: number;
  capturedEOL: boolean;
  /** The end (or while) regex, its back references resolved. */
  end: Re | undefined;
  /** The innermost begin/while frame from this one up (itself included). */
  lastWhile: Frame | undefined;
  nameScopes: Scopes;
  contentScopes: Scopes;
}

/** A text being scanned (a line, or a line up to a capture's end) and its lookups. */
interface Scan {
  id: number;
  /** Its index in the pool (how deep in captures' patterns it is). */
  depth: number;
  line: string;
  unicode: boolean;
  /** Where its last character other than ASCII is, and its last surrogate (-1: none). */
  lastNonAscii: number;
  lastSurrogate: number;
  /**
   * For the line a scan's text is a prefix of (captures' patterns scan the line up to the
   * capture's end): the last character other than ASCII, and the last surrogate, before each index.
   */
  before: { nonAscii: Int32Array; surrogate: Int32Array } | undefined;
  /** A run of spaces (from, to): the next character that isn't one is at `to`. */
  wsFrom: number;
  wsTo: number;
  /** For each ASCII character, its next index from where it was last looked up (-1: none). */
  next: Int32Array;
  /** Where that lookup was from, and the scan it was in. */
  from: Int32Array;
  stamp: Int32Array;
  /** A long line's window: its text and where it starts and ends in the line. */
  win: string;
  winStart: number;
  winEnd: number;
  winShift: number;
}
let scans = 0;
let depth = 0;
const pool: Scan[] = [];
/** Lines longer than this are matched in windows: WINDOW_BACK before the position, WINDOW_AHEAD after. */
const LONG_LINE = 3000;
const WINDOW_BACK = 300;
const WINDOW_AHEAD = 3000;
const NON_ASCII = /[^\0-\x7f]/;

interface Found {
  rule: Rule | undefined;
  m: RegExpExecArray;
  priority: number;
}

/**
 * What a rule's patterns (with an end, or none) matched in a scan: nothing at the positions
 * between `lo` and `hi` (both left out), and `found` at `hi` (undefined: not known), with `\G` and
 * `\A` not matching (as they don't past the position a match is looked for from).
 */
interface Memo {
  scan: number;
  end: Re | undefined;
  lo: number;
  hi: number;
  found: Found | undefined;
}

/** Scopes `code` with the grammar of `scope` (added to `registry`), into `out` (its root first). */
export function tokenize(registry: Registry, scope: string, code: string, out: Emitter): void {
  const linked = registry.linkedFor(scope);
  if (!linked) throw new Error("no grammar " + scope);
  dropScopes();
  let root = roots.get(out.root);
  if (!root) roots.set(out.root, (root = new Scopes(out.root)));
  let stack: Frame = {
    parent: undefined,
    rule: linked.root,
    line: -1,
    enterPos: -1,
    anchorPos: -1,
    capturedEOL: false,
    end: undefined,
    lastWhile: undefined,
    nameScopes: root,
    contentScopes: root,
  };
  const injections = linked.injections;
  let lineNo = 0;
  let lineStart = 0;
  /** How much of the line's text (with its line break) is the code's. */
  let realLen = 0;
  /** How far the code is emitted (an index in the code). */
  let emitted = 0;
  let firstLine = true;

  const produce = (scopes: Scopes, end: number) => {
    const abs = lineStart + (end < realLen ? end : realLen);
    if (abs > emitted) {
      out.raw(code.slice(emitted, abs), scopes.s);
      emitted = abs;
    }
  };

  for (let pos = 0; ;) {
    const nl = code.indexOf("\n", pos);
    let e = nl < 0 ? code.length : nl;
    // `\r\n` is a line break (Shiki's lines leave the `\r` out)
    if (nl >= 0 && e > pos && code.charCodeAt(e - 1) === 13) e--;
    lineStart = pos;
    realLen = (nl < 0 ? code.length : nl + 1) - pos;
    if (e > pos) {
      const line = code.slice(pos, e) + "\n";
      stack = tokenizeLine(line, firstLine, 0, stack, true, NON_ASCII.test(line));
      firstLine = false;
    }
    produce(stack.contentScopes, realLen);
    if (nl < 0) break;
    pos = nl + 1;
    lineNo++;
  }
  dropScopes();

  function tokenizeLine(
    line: string,
    isFirstLine: boolean,
    linePos: number,
    stack: Frame,
    checkWhile: boolean,
    unicode: boolean,
    parent?: Scan,
  ): Frame {
    let s = pool[depth];
    if (!s)
      pool[depth] = s = {
        id: 0,
        depth,
        line: "",
        unicode: false,
        lastNonAscii: -1,
        lastSurrogate: -1,
        before: undefined,
        wsFrom: 0,
        wsTo: -1,
        next: new Int32Array(128),
        from: new Int32Array(128),
        stamp: new Int32Array(128),
        win: "",
        winStart: 0,
        winEnd: 0,
        winShift: 0,
      };
    depth++;
    s.id = ++scans;
    s.line = line;
    s.unicode = unicode;
    s.lastNonAscii = -1;
    s.lastSurrogate = -1;
    s.before = undefined;
    s.wsTo = -1;
    if (unicode && parent) {
      // a prefix of the parent's text: its own when they are in it, else looked up (in a table
      // made once per line: a capture's scan isn't a scan of the line from its end)
      const len = line.length;
      if (parent.lastNonAscii < len && parent.lastSurrogate < len) {
        s.lastNonAscii = parent.lastNonAscii;
        s.lastSurrogate = parent.lastSurrogate;
      } else {
        const b = (parent.before ??= tables(parent.line));
        s.lastNonAscii = b.nonAscii[len]!;
        s.lastSurrogate = b.surrogate[len]!;
      }
      s.before = parent.before;
    } else if (unicode)
      for (let k = line.length - 1; k >= 0; k--) {
        const c = line.charCodeAt(k);
        if (c < 128) continue;
        if (s.lastNonAscii < 0) s.lastNonAscii = k;
        if (c >= 0xd800 && c <= 0xdfff) {
          s.lastSurrogate = k;
          break;
        }
      }
    s.win = "";
    try {
      return scanLine(line, s, isFirstLine, linePos, stack, checkWhile);
    } finally {
      depth--;
    }
  }

  function scanLine(
    line: string,
    scan: Scan,
    isFirstLine: boolean,
    linePos: number,
    stack: Frame,
    checkWhile: boolean,
  ): Frame {
    const lineLength = line.length;
    let anchor = -1;
    if (checkWhile) {
      // begin/while rules, outermost first: one that no longer matches pops (with those inside it)
      anchor = stack.capturedEOL ? 0 : -1;
      const whiles: Frame[] = [];
      for (let f = stack.lastWhile; f; f = f.parent?.lastWhile) whiles.push(f);
      for (let w = whiles.pop(); w; w = whiles.pop()) {
        const m = search(scan, linePos, w.end!, linePos === anchor, isFirstLine);
        if (!m) {
          stack = w.parent!;
          break;
        }
        produce(w.contentScopes, m.index);
        captures(line, scan, isFirstLine, w, w.rule.endCaps, m);
        const end = m.index + m[0].length;
        produce(w.contentScopes, end);
        anchor = end;
        if (end > linePos) {
          linePos = end;
          isFirstLine = false;
        }
      }
    }
    for (;;) {
      let found = matchRule(scan, isFirstLine, linePos, stack, anchor);
      if (injections.length) {
        const inj = matchInjections(scan, isFirstLine, linePos, stack, anchor, found);
        if (inj) found = inj;
      }
      if (!found) {
        produce(stack.contentScopes, lineLength);
        return stack;
      }
      const m = found.m;
      const start = m.index;
      const end = start + m[0].length;
      const advanced = end > linePos;
      if (found.rule === undefined) {
        // the end of the current rule
        const rule = stack.rule;
        produce(stack.contentScopes, start);
        const popped: Frame = { ...stack, contentScopes: stack.nameScopes };
        captures(line, scan, isFirstLine, popped, rule.endCaps, m);
        produce(popped.contentScopes, end);
        stack = popped.parent!;
        anchor = popped.line === lineNo ? popped.anchorPos : -1;
        if (!advanced && popped.line === lineNo && popped.enterPos === linePos) {
          // pushed and popped without advancing: the rest of the line stays in it
          produce(popped.contentScopes, lineLength);
          return popped;
        }
      } else {
        const rule = found.rule;
        produce(stack.contentScopes, start);
        const before = stack;
        const nameScopes = stack.contentScopes.push(nameOf(rule.name, line, m));
        const pushed: Frame = {
          parent: stack,
          rule,
          line: lineNo,
          enterPos: linePos,
          anchorPos: anchor,
          capturedEOL: end === lineLength,
          end: undefined,
          lastWhile: rule.kind === Kind.BeginWhile ? undefined : before.lastWhile,
          nameScopes,
          contentScopes: nameScopes,
        };
        if (rule.kind === Kind.BeginWhile) pushed.lastWhile = pushed;
        stack = pushed;
        if (rule.kind !== Kind.Match) {
          captures(line, scan, isFirstLine, pushed, rule.caps, m);
          produce(nameScopes, end);
          anchor = end;
          pushed.contentScopes = nameScopes.push(nameOf(rule.content, line, m));
          pushed.end = rule.endRefs ? linked!.resolveEnd(rule, m) : rule.end;
          if (!advanced && sameRule(before, pushed)) {
            // the same rule again without advancing: the rest of the line as it is
            stack = before;
            produce(stack.contentScopes, lineLength);
            return stack;
          }
        } else {
          captures(line, scan, isFirstLine, pushed, rule.caps, m);
          produce(nameScopes, end);
          stack = before;
          if (!advanced) {
            // a match that doesn't advance: the rest of the line one rule up
            if (stack.parent) stack = stack.parent;
            produce(stack.contentScopes, lineLength);
            return stack;
          }
        }
      }
      if (end > linePos) {
        linePos = end;
        isFirstLine = false;
      }
    }
  }

  function sameRule(before: Frame, pushed: Frame): boolean {
    const at = pushed.enterPos;
    for (
      let f: Frame | undefined = before;
      f && f.line === lineNo && f.enterPos === at;
      f = f.parent
    )
      if (f.rule === pushed.rule) return true;
    return false;
  }

  /** The bucket key at `q` (see KEYS). */
  function keyAt(scan: Scan, q: number): number {
    const line = scan.line;
    const len = line.length;
    const c = q < len ? line.charCodeAt(q) : -1;
    const start = q === 0 ? 130 : 0;
    if (c >= 0 && c < 128 && SPACE_INDEX[c]! >= 0) {
      // the next character that isn't a space (the run's end, found once per run)
      let p: number;
      if (q >= scan.wsFrom && q < scan.wsTo) p = scan.wsTo;
      else {
        p = q + 1;
        while (p < len) {
          const d = line.charCodeAt(p);
          if (d >= 128 || SPACE_INDEX[d]! < 0) break;
          p++;
        }
        scan.wsFrom = q;
        scan.wsTo = p;
      }
      const d = p < len ? line.charCodeAt(p) : -1;
      return 260 + SPACE_INDEX[c]! * 260 + start + (d < 0 ? END : d < 128 ? d : OTHER);
    }
    return start + (c < 0 ? END : c < 128 ? c : OTHER);
  }

  /** The leftmost match from `linePos` of the frame's end and patterns (first in order wins). */
  function matchRule(
    scan: Scan,
    isFirstLine: boolean,
    linePos: number,
    frame: Frame,
    anchor: number,
  ): Found | undefined {
    const rule = frame.rule;
    const end = rule.kind === Kind.BeginEnd ? frame.end : undefined;
    return firstMatch(
      (rule.memo ??= []),
      scan,
      linePos,
      scan.line.length + 1,
      linePos === anchor,
      isFirstLine,
      rule,
      end,
    );
  }

  /** The injections' leftmost match, if it comes before the rule's (or with it, for `L:`). */
  function matchInjections(
    scan: Scan,
    isFirstLine: boolean,
    linePos: number,
    frame: Frame,
    anchor: number,
    found: Found | undefined,
  ): Found | undefined {
    const apply = frame.contentScopes.injections(linked!);
    if (!apply.length) return undefined;
    const line = scan.line;
    const limit = found ? found.m.index : line.length;
    const allowG = linePos === anchor;
    let best: Found | undefined;
    let bestAt = limit + 1;
    for (const inj of apply) {
      const f = firstMatch(
        (inj.rule.injMemo ??= []),
        scan,
        linePos,
        bestAt,
        allowG,
        isFirstLine,
        inj.rule,
        undefined,
      );
      // (a match is rated by where it starts: past where it was looked for from with `\K`)
      if (f && f.m.index < bestAt) {
        best = { rule: f.rule, m: f.m, priority: inj.priority };
        bestAt = f.m.index;
      }
      if (bestAt === linePos) break;
    }
    if (!best) return undefined;
    if (!found || bestAt < found.m.index || (best.priority === -1 && bestAt === found.m.index))
      return best;
    return undefined;
  }

  /**
   * The leftmost match before `limit` of a rule's patterns (and an end), from `linePos`; what it
   * found on the line before, from further back, is used again (as Oniguruma's scanner does): the
   * positions between found nothing, and a match found further on is the match (but where `\G`
   * may match now).
   */
  function firstMatch(
    memos: Memo[],
    scan: Scan,
    linePos: number,
    limit: number,
    allowG: boolean,
    isFirstLine: boolean,
    rule: Rule,
    end: Re | undefined,
  ): Found | undefined {
    let memo = memos[scan.depth];
    if (!memo)
      memos[scan.depth] = memo = { scan: 0, end: undefined, lo: 0, hi: 0, found: undefined };
    let q = linePos;
    if (memo.scan === scan.id && memo.end === end && memo.lo < linePos && linePos <= memo.hi) {
      if (linePos < memo.hi) {
        if (allowG) {
          const f = matchAt(scan, linePos, true, false, rule, end);
          if (f) return f;
        }
        q = memo.hi;
        if (memo.found) return q < limit ? memo.found : undefined;
      } else if (memo.found && !allowG) return q < limit ? memo.found : undefined;
    } else {
      memo.scan = scan.id;
      memo.end = end;
      memo.lo = memo.hi = linePos;
      memo.found = undefined;
    }
    // (matchAt's loop, inlined: the hot path)
    const line = scan.line;
    const endFirst = end !== undefined && !rule.endLast;
    const endLast = end !== undefined && rule.endLast;
    for (; q < limit; q++) {
      if (scan.unicode && q > linePos && isLowSurrogateAt(line, q)) continue;
      const g = allowG && q === linePos;
      const a = isFirstLine && q === 0;
      const key = keyAt(scan, q);
      let m: RegExpExecArray | null = null;
      let r: Rule | undefined;
      if (endFirst && fitsKey(end, key)) m = exec(end, scan, q, g, a);
      if (m === null) {
        const cands = linked!.candidates(rule, key);
        for (let k = 0; k < cands.length && m === null; k++) {
          r = cands[k]!;
          m = exec(r.head!, scan, q, g, a);
        }
        if (m === null) {
          r = undefined;
          if (endLast && fitsKey(end, key)) m = exec(end, scan, q, g, a);
        }
      }
      if (m !== null) {
        const f: Found = { rule: r, m, priority: 0 };
        memo.hi = q;
        memo.found = g || a ? undefined : f;
        return f;
      }
    }
    if (limit > memo.hi) memo.hi = limit;
    return undefined;
  }

  /** A rule's patterns' (and an end's) match at `q`. */
  function matchAt(
    scan: Scan,
    q: number,
    g: boolean,
    a: boolean,
    rule: Rule,
    end: Re | undefined,
  ): Found | undefined {
    const key = keyAt(scan, q);
    const endLast = rule.endLast;
    if (end !== undefined && !endLast && fitsKey(end, key)) {
      const m = exec(end, scan, q, g, a);
      if (m) return { rule: undefined, m, priority: 0 };
    }
    const cands = linked!.candidates(rule, key);
    for (let k = 0; k < cands.length; k++) {
      const r = cands[k]!;
      const m = exec(r.head!, scan, q, g, a);
      if (m) return { rule: r, m, priority: 0 };
    }
    if (end !== undefined && endLast && fitsKey(end, key)) {
      const m = exec(end, scan, q, g, a);
      if (m) return { rule: undefined, m, priority: 0 };
    }
    return undefined;
  }

  /** A regex's leftmost match from `from` (a while rule's condition). */
  function search(
    scan: Scan,
    from: number,
    re: Re,
    allowG: boolean,
    isFirstLine: boolean,
  ): RegExpExecArray | null {
    const line = scan.line;
    for (let q = from; q <= line.length; q++) {
      if (scan.unicode && q > from && isLowSurrogateAt(line, q)) continue;
      if (!fitsKey(re, keyAt(scan, q))) continue;
      const m = exec(re, scan, q, allowG && q === from, isFirstLine && q === 0);
      if (m) return m;
    }
    return null;
  }

  function exec(re: Re, scan: Scan, q: number, g: boolean, a: boolean): RegExpExecArray | null {
    const line = scan.line;
    if (re.prev !== undefined) {
      if (q === 0) return null;
      const p = line.charCodeAt(q - 1);
      if (re.prev[p < 128 ? p : OTHER] !== 1) return null;
    }
    if (re.second !== undefined) {
      const c = q + 1 < line.length ? line.charCodeAt(q + 1) : -1;
      if (re.second[c < 0 ? END : c < 128 ? c : OTHER] !== 1) return null;
    }
    if (re.req || re.reqSets.length) {
      // the characters every match has (from q on): each one's next place, looked up once per scan
      for (let k = 0; k < re.req.length; k++)
        if (nextAt(scan, re.req.charCodeAt(k), q) < 0) return null;
      // and one of each set it needs one of
      for (let k = 0; k < re.reqSets.length; k++) {
        const set = re.reqSets[k]!;
        let found = false;
        for (let j = 0; j < set.length && !found; j++) {
          const c = set.charCodeAt(j);
          // (U+0080: any character other than ASCII)
          found = c === 0x80 ? scan.lastNonAscii >= q : nextAt(scan, c, q) >= 0;
        }
        if (!found) return null;
      }
    }
    // (a long line's window: what it needs must be in it)
    if (line.length > LONG_LINE && q > 0 && !inWindowNeeds(re, scan, q)) return null;
    if (re.lit !== undefined) {
      if (!line.startsWith(re.lit, q)) return null;
      const m = [re.lit] as unknown as RegExpExecArray;
      m.index = q;
      m.indices = [[q, q + re.lit.length]] as unknown as RegExpIndicesArray;
      return m;
    }
    if (re.kw !== undefined) return kwMatch(re.kw, scan, q);
    if (re.lead !== undefined && !leadPasses(re.lead, line, q)) return null;
    // the Unicode reading where the text the regex can look at (from `lb` characters before q to
    // the end) isn't ASCII, or (if its readings mean the same there) has astral characters
    let unicode = false;
    if (scan.lastNonAscii >= 0 && scan.lastNonAscii >= q - re.lb)
      unicode = !re.inv || (scan.lastSurrogate >= 0 && scan.lastSurrogate >= q - re.lb);
    const r = re.get((unicode ? 4 : 0) | (re.g && g ? 2 : 0) | (re.a && a ? 1 : 0));
    let text = line;
    let shift = 0;
    if (line.length > LONG_LINE && q > 0) {
      // a long line: the regexes see a window of it around q (lookarounds stay bounded: linear time);
      // at its start, all of it (a regex of the whole line, `^…$`, would fail on a window by every
      // way its repeats can split the window, often catastrophically; it is tried once per line)
      if (movesWindow(scan, q)) {
        scan.winStart = Math.max(0, q - WINDOW_BACK);
        scan.winEnd = Math.min(line.length, q + WINDOW_AHEAD);
        // (a noncharacter stands for the text cut off on either side)
        const pre = scan.winStart > 0 ? "\ufdd0" : "";
        scan.win =
          pre +
          line.slice(scan.winStart, scan.winEnd) +
          (scan.winEnd < line.length ? "\ufdd0" : "");
        scan.winShift = scan.winStart - pre.length;
      }
      text = scan.win;
      shift = scan.winShift;
    }
    r.lastIndex = q - shift;
    const m = r.exec(text);
    if (m && shift) {
      m.index += shift;
      if (m.indices)
        for (let k = 0; k < m.indices.length; k++) {
          const x = m.indices[k];
          if (x) m.indices[k] = [x[0] + shift, x[1] + shift];
        }
    }
    if (m && re.keep !== undefined) {
      // `\K`: the match starts where the last one passed is (it was looked for from q, as
      // Oniguruma's scanner looks for it)
      let k = m.index;
      for (const g of re.keep) {
        const x = m.indices![g];
        if (x && x[0] > k) k = x[0];
      }
      if (k > m.index) {
        const e = m.index + m[0].length;
        m[0] = line.slice(k, e);
        m.indices![0] = [k, e];
        m.index = k;
      }
    }
    return m;
  }

  /**
   * Whether what a regex needs (exec's checks, and a set with the line break in it) is in the
   * window it sees at q (0 < q) on a long line. A window that ends before the line hasn't its line
   * break: a regex that needs it (or one of the others in its set, none there) would read to the
   * window's end and fail, from each position (as Oniguruma's search from the first fails for all).
   */
  function inWindowNeeds(re: Re, scan: Scan, q: number): boolean {
    // (a literal and a list of words are matched on the line)
    if (re.lit !== undefined || re.kw !== undefined) return true;
    const end = windowEndAt(scan, q);
    if (end >= scan.line.length) return true;
    for (let k = 0; k < re.req.length; k++)
      if (!inWindow(scan, re.req.charCodeAt(k), q, end)) return false;
    for (let k = 0; k < re.reqSets.length; k++)
      if (!hasOneOf(scan, re.reqSets[k]!, q, end)) return false;
    return re.nl === undefined || hasOneOf(scan, re.nl, q, end);
  }

  /** Whether an ASCII character is in the scan's text from q to `end`. */
  function inWindow(scan: Scan, c: number, q: number, end: number): boolean {
    const at = nextAt(scan, c, q);
    return at >= 0 && at < end;
  }

  /**
   * Whether one of a set's characters is in the text from q to `end` (U+0080: maybe, if any
   * character from q isn't ASCII).
   */
  function hasOneOf(scan: Scan, set: string, q: number, end: number): boolean {
    for (let j = 0; j < set.length; j++) {
      const c = set.charCodeAt(j);
      if (c === 0x80 ? scan.lastNonAscii >= q : inWindow(scan, c, q, end)) return true;
    }
    return false;
  }

  /** An ASCII character's next index from q (-1: none), looked up once per scan. */
  function nextAt(scan: Scan, c: number, q: number): number {
    let at = scan.next[c]!;
    // (looked up again when the last lookup was from further on and found none, or found it before q)
    if (scan.stamp[c] !== scan.id || (at >= 0 ? at < q : scan.from[c]! > q)) {
      scan.stamp[c] = scan.id;
      scan.from[c] = q;
      scan.next[c] = at = scan.line.indexOf(String.fromCharCode(c), q);
    }
    return at;
  }

  /** A list of words' match at `q` (as its regex would match it), or null. */
  function kwMatch(kw: Kw, scan: Scan, q: number): RegExpExecArray | null {
    const line = scan.line;
    const spec = kw.spec;
    for (let pass = 0; pass < 2; pass++) {
      let p = q;
      if (spec.pre) {
        if (pass === 0) {
          if (!line.startsWith(spec.pre, q)) continue;
          p += spec.pre.length;
        } else if (!spec.preOpt) return null;
      } else if (pass === 1) return null;
      const prev = codePointBefore(line, p);
      let ok = true;
      for (let k = 0; k < kw.before.length; k++) {
        const g = kw.before[k]!;
        if (inGuard(g, prev) === g.neg) {
          ok = false;
          break;
        }
      }
      if (!ok) continue;
      if (kw.words === undefined) {
        kw.words = new Map();
        kw.folded = new Map();
        const fold = new Set(spec.fold);
        for (let k = 0; k < spec.alts.length; k++) {
          if (!spec.alts[k]) continue;
          const map = spec.ci || fold.has(k) ? kw.folded : kw.words;
          for (const w of spec.alts[k]!.split(",")) {
            if (!map.has(w)) map.set(w, k);
            kw.lengths |= 1 << Math.min(w.length, 31);
            if (w.length > kw.longest) kw.longest = w.length;
          }
        }
      }
      // the word: the run of the characters the guard after excludes (no longer than the longest
      // word: a longer run is none of them, and isn't read to its end from each position)
      let e = p;
      let ascii = true;
      const run = kw.run;
      for (;;) {
        if (e >= line.length) break;
        if (e - p > kw.longest) {
          ok = false;
          break;
        }
        const c = line.charCodeAt(e);
        if (c < 128) {
          if (run.bits[c] !== 1) break;
          e++;
        } else {
          const cp = line.codePointAt(e)!;
          if (!inGuard(run, cp)) break;
          ascii = false;
          e += cp > 0xffff ? 2 : 1;
        }
      }
      let alt = Infinity;
      if (ok && e > p) {
        const next = codePointAt(line, e);
        for (let k = 0; k < kw.after.length; k++) {
          const g = kw.after[k]!;
          if (inGuard(g, next) === g.neg) {
            ok = false;
            break;
          }
        }
        if (ok && !((kw.lengths >>> Math.min(e - p, 31)) & 1)) ok = false;
        if (ok) {
          const word = line.slice(p, e);
          alt = kw.words!.get(word) ?? Infinity;
          if (kw.folded!.size) {
            const f = kw.folded!.get(ascii ? word.toLowerCase() : foldWord(word, spec.ci === 1));
            if (f !== undefined && f < alt) alt = f;
          }
        }
      }
      // an alternative before it that is a regex of its own
      for (let k = 0; k < kw.irr.length; k++) {
        const [n, re] = kw.irr[k]!;
        if (n > alt) break;
        const c = p < line.length ? line.charCodeAt(p) : -1;
        if (re.first !== undefined && re.first[c < 0 ? END : c < 128 ? c : OTHER] !== 1) continue;
        const r = exec(re, scan, p, false, false);
        if (r) {
          e = r.index + r[0].length;
          alt = n;
          break;
        }
      }
      if (alt === Infinity) continue;
      const m = new Array(spec.groups + 1) as unknown as RegExpExecArray;
      const idx = new Array(spec.groups + 1) as unknown as RegExpIndicesArray;
      m[0] = line.slice(q, e);
      idx[0] = [q, e];
      if (spec.preCap && p > q) {
        m[spec.preCap] = spec.pre;
        idx[spec.preCap] = [q, p];
      }
      if (spec.cap) {
        m[spec.cap] = line.slice(p, e);
        idx[spec.cap] = [p, e];
      }
      m.index = q;
      m.indices = idx;
      return m;
    }
    return null;
  }

  /** A match's captures (vscode-textmate's handleCaptures): scopes, nested by range; patterns retokenize. */
  function captures(
    line: string,
    scan: Scan,
    isFirstLine: boolean,
    frame: Frame,
    caps: Cap[] | undefined,
    m: RegExpExecArray,
  ): void {
    if (caps === undefined) return;
    const idx = m.indices!;
    const maxEnd = m.index + m[0].length;
    const count = Math.min(caps.length, idx.length);
    let local: Array<[Scopes, number]> | undefined;
    for (let i = 0; i < count; i++) {
      const cap = caps[i];
      if (cap === undefined) continue;
      const r = idx[i];
      if (!r || r[0] === r[1]) continue;
      if (r[0] > maxEnd) break;
      while (local?.length && local[local.length - 1]![1] <= r[0]) {
        const [s, e] = local.pop()!;
        produce(s, e);
      }
      produce(local?.length ? local[local.length - 1]![0] : frame.contentScopes, r[0]);
      if (cap.rule) {
        const nameScopes = frame.contentScopes.push(nameOf(cap.name, line, m));
        const clone: Frame = {
          parent: frame,
          rule: cap.rule,
          line: lineNo,
          enterPos: r[0],
          anchorPos: -1,
          capturedEOL: false,
          end: undefined,
          lastWhile: frame.lastWhile,
          nameScopes,
          contentScopes: nameScopes.push(nameOf(cap.content, line, m)),
        };
        tokenizeLine(
          line.slice(0, r[1]),
          isFirstLine && r[0] === 0,
          r[0],
          clone,
          false,
          scan.unicode,
          scan,
        );
        continue;
      }
      if (cap.name) {
        const base = local?.length ? local[local.length - 1]![0] : frame.contentScopes;
        (local ??= []).push([base.push(nameOf(cap.name, line, m)), r[1]]);
      }
    }
    while (local?.length) {
      const [s, e] = local.pop()!;
      produce(s, e);
    }
  }
}

/** For each index of a line: the last character other than ASCII, and surrogate, before it (-1). */
function tables(line: string): { nonAscii: Int32Array; surrogate: Int32Array } {
  const nonAscii = new Int32Array(line.length + 1);
  const surrogate = new Int32Array(line.length + 1);
  let na = -1;
  let su = -1;
  for (let k = 0; k < line.length; k++) {
    nonAscii[k] = na;
    surrogate[k] = su;
    const c = line.charCodeAt(k);
    if (c >= 128) {
      na = k;
      if (c >= 0xd800 && c <= 0xdfff) su = k;
    }
  }
  nonAscii[line.length] = na;
  surrogate[line.length] = su;
  return { nonAscii, surrogate };
}

/** Whether a long line's window is moved for a regex tried at q (0 < q: see exec). */
function movesWindow(scan: Scan, q: number): boolean {
  return (
    scan.win === "" ||
    q < scan.winStart + (scan.winStart > 0 ? WINDOW_BACK / 2 : 0) ||
    (q + WINDOW_AHEAD / 2 > scan.winEnd && scan.winEnd < scan.line.length)
  );
}

/** Where the window a regex tried at q sees ends (as exec moves it: the scan isn't changed). */
function windowEndAt(scan: Scan, q: number): number {
  return movesWindow(scan, q) ? Math.min(scan.line.length, q + WINDOW_AHEAD) : scan.winEnd;
}

function isLowSurrogateAt(line: string, q: number): boolean {
  const c = line.charCodeAt(q);
  if (c < 0xdc00 || c > 0xdfff) return false;
  const p = line.charCodeAt(q - 1);
  return p >= 0xd800 && p <= 0xdbff;
}

/**
 * Compiles a grammar's regexes (their ASCII reading, `\G` and `\A` as they would be away from the
 * line's start) ahead of use: the cost a first highlight otherwise pays for those it runs.
 */
export function precompile(g: GrammarData): void {
  for (let id = 0; id < bodyOf(g).regexes.length; id++) {
    const re = regexOf(g, id);
    if (re.lit !== undefined || re.kw !== undefined) continue;
    const r = re.get(0);
    // (V8 compiles a regex when it first runs)
    r.lastIndex = 0;
    r.exec("");
  }
}

/** For benchmarks: how many regexes are compiled so far. */
export function engineStats(): { regexes: number; scopeChars: number } {
  return { regexes: compiled.size, scopeChars };
}
