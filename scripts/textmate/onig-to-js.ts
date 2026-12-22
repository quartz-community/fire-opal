// Dev-only: Oniguruma regexes (as vscode-oniguruma, and so Shiki, compiles them: Unicode, all groups
// numbered) translated into JavaScript regexes for src/textmate/engine.ts, with what the engine needs
// to know about each: where a match can start (the character there, past spaces, the one before,
// the second one), which characters every match has, whether it is plain text or a list of words
// (looked up, see Keywords), the tests of one character it starts with (the engine's, see leadOf),
// how far before its start it can look. Parsing is
// oniguruma-parser's (the parser of oniguruma-to-es, Shiki's JavaScript engine), so every
// Oniguruma construct is read as Oniguruma reads it; the translation is this file's.
//
// Each regex comes in two readings, merged into one source: for ASCII text (classes as the ASCII
// characters they match, no `u` flag: the fast common case) and for any other (the `u` flag,
// Unicode's properties). A regex case-insensitive throughout has its letters' cases spelled out
// (`[aA]`, the Kelvin sign and long s with `k` and `s`) where that reads as the `i` flag does,
// checked class by class: V8 compiles case-insensitive regexes several times slower. Where they differ the source has `\uE000 ascii \uE001 unicode
// \uE002`, or for a common pair one character from U+E005 (READINGS); the engine picks one side
// when it compiles the regex. `\G` and `\A` are U+E003 and U+E004 (the engine compiles a variant
// where each can match and one where it can't). An end or while regex's back references to its
// begin's captures are U+E100 + group (+ 0x40 case-insensitive): the engine puts the captured text
// there.
//
// Oniguruma's constructs and how they are read: atomic groups and possessive repeats as
// `(?=(X))\N` (a possessive repeat of one set as `X*(?!X)`); scoped and isolated flags (`(?i:…)`,
// `a(?i)b|c` = `a(?i:b|c)`, `(?x)`, `(?m)` as dot-all) by case variants or the `i` flag where the
// whole regex is case-insensitive; POSIX brackets, `\p{…}` (scripts too), `\h`, `\R`, `\N`,
// `\O`, nested classes and `&&` intersections (as lookaheads in the Unicode reading); named groups
// and backreferences (numbered: all groups count, as with ONIG_OPTION_CAPTURE_GROUP); subexpression
// calls (`\g<name>`, `\g<1>`, `\g<0>`) inlined; `\A`, `\z` (vscode-textmate's `$(?!\n)(?<!\n)`),
// `\Z`, `\G`, `^` and `$` (a line's, not before `\r`), `\b` by Unicode's word characters; astral
// `\x{…}`; `a{n}?` as `(?:a{n})?`; absent repeaters `(?~X)`; `\K` as an empty group (flag `K`
// and its group: the engine starts the match there), outside repeats and lookarounds only.
//
// Not exact: a backreference to a group that didn't take part matches empty (in Oniguruma it
// fails); a capture inside a repeat keeps the last iteration's value in Oniguruma even when that
// iteration skipped it, in JS it is reset (Ada's `\d(?:(_)?\d)*`); case-insensitive parts of a
// regex that isn't case-insensitive throughout fold by simple case mapping (no `ß` = `ss`), and with
// the `i` flag JS folds simply too; subexpression calls are inlined three deep (their captures aren't
// recorded); an absent repeater `(?~X)` stops before any X starting in it, even one reaching past its
// end; atomic groups in a lookbehind are plain groups. Oniguruma gives up a search past its
// backtracking limit (vscode-oniguruma then reports no match for the whole scanner: Shiki leaves the
// rest of that line unscoped); JS backtracks on (a nested repeat on a long word can take long).
import { parse } from "oniguruma-parser/parser";

// ------------------------------------------------------------------------------------------------
// the regex as a tree (oniguruma-parser's), reduced to what the translation needs

type ONode = any;

/** A character set: the ASCII characters it has (and if any other), its source in each reading. */
interface SetIR {
  t: "set";
  bits: Uint8Array;
  other: boolean;
  a: string;
  u: string;
  /** Only word characters (`\w`'s) / none of them: a `\b` next to it decides by one side. */
  word: boolean;
  nonWord: boolean;
}
type IR =
  | SetIR
  | { t: "seq"; items: IR[] }
  | { t: "alt"; alts: IR[] }
  | { t: "cap"; onig: number; js: number; body: IR }
  | { t: "group"; body: IR }
  | { t: "atomic"; js: number; body: IR }
  | { t: "rep"; body: IR; min: number; max: number; lazy: boolean; poss: boolean }
  | { t: "look"; behind: boolean; neg: boolean; body: IR }
  | { t: "assert"; k: "^" | "$" | "G" | "A" | "z" | "Z" | "b" | "B" }
  | { t: "bref"; onig: number[] }
  | { t: "ph"; n: number; ci: boolean }
  | { t: "absent"; body: IR }
  /** `\R`: a line break sequence. */
  | { t: "newline" };

interface Ctx {
  ci: boolean;
  dot: boolean;
  /** Inside a lookbehind (atomic groups are plain groups there). */
  behind: boolean;
  /** Inside an inlined subexpression call (its captures aren't recorded). */
  call: number;
  calls: string[];
  /** Inside a repeat (of more than once) / a lookaround or absent repeater (no `\K` there). */
  rep?: boolean;
  look?: boolean;
}

// ------------------------------------------------------------------------------------------------
// character sets

/**
 * Oniguruma's word characters (`\w`, `\b`): Alphabetic, marks, decimal digits, connector punctuation
 * and, from its Latin-1 table, superscripts and vulgar fractions (² ³ ¹ ¼ ½ ¾). Checked against
 * vscode-oniguruma at every code point: the same, but for those Oniguruma's Unicode doesn't have yet.
 */
const WORD_U = "\\p{Alpha}\\p{M}\\p{Nd}\\p{Pc}\\xB2\\xB3\\xB9\\xBC-\\xBE";
const SPACE_U = "\\p{White_Space}";
/** POSIX brackets as Oniguruma reads them in Unicode (Oniguruma 6.9.9): class contents. */
const POSIX_U: Record<string, string> = {
  alnum: "\\p{Alpha}\\p{Nd}",
  alpha: "\\p{Alpha}",
  ascii: "\\0-\\x7f",
  blank: "\\p{Zs}\\t",
  cntrl: "\\p{Cc}",
  digit: "\\p{Nd}",
  lower: "\\p{Lower}",
  punct: "\\p{P}\\p{S}",
  space: SPACE_U,
  upper: "\\p{Upper}",
  word: "\\p{Alpha}\\p{M}\\p{Nd}\\p{Pc}",
  xdigit: "0-9A-Fa-f",
};
const ascii = (c: number) => String.fromCharCode(c);

function propertyU(name: string, negate: boolean): string {
  const p = negate ? "\\P" : "\\p";
  for (const form of [name, "sc=" + name, "scx=" + name])
    try {
      new RegExp(`\\p{${form}}`, "u");
      return `${p}{${form}}`;
    } catch {}
  const slug = name.replace(/[-_ ]/g, "").toLowerCase();
  const known: Record<string, string> = {
    alphabetic: "Alphabetic",
    alpha: "Alphabetic",
    xidc: "XID_Continue",
    xids: "XID_Start",
    any: "Any",
    assigned: "Assigned",
    ascii: "ASCII",
  };
  if (known[slug]) return `${p}{${known[slug]}}`;
  throw new Error("Unicode property " + name);
}

/** A set's ASCII characters, from its Unicode reading (case-insensitive as Oniguruma, `i` and `u`). */
function evalSet(u: string, ci: boolean): Uint8Array {
  const re = new RegExp("^(?:" + u + ")$", ci ? "iu" : "u");
  const bits = new Uint8Array(128);
  for (let k = 0; k < 128; k++) bits[k] = re.test(ascii(k)) ? 1 : 0;
  return bits;
}

const isWordCode = (k: number) =>
  (k >= 48 && k <= 57) || (k >= 65 && k <= 90) || (k >= 97 && k <= 122) || k === 95;

/** A class's characters escaped (in a class, or not). */
function esc(cp: number, inClass: boolean): string {
  if (cp < 128) {
    const c = ascii(cp);
    if (/[A-Za-z0-9_]/.test(c)) return c;
    if (cp >= 0x21 && cp <= 0x7e) {
      if (inClass) return "]\\^-[".includes(c) ? "\\" + c : c === "/" ? "\\/" : c;
      return "^$\\.*+?()[]{}|/".includes(c) ? "\\" + c : c;
    }
    if (cp === 32) return " ";
    if (cp === 9) return "\\t";
    if (cp === 10) return "\\n";
    if (cp === 13) return "\\r";
    return "\\x" + cp.toString(16).padStart(2, "0");
  }
  if (cp > 0xffff) return "\\u{" + cp.toString(16) + "}";
  return "\\u" + cp.toString(16).padStart(4, "0");
}

/** ASCII characters as class contents (ranges). */
function ranges(bits: Uint8Array, want: number): string {
  let s = "";
  for (let k = 0; k < 128; k++) {
    if (bits[k] !== want) continue;
    let e = k;
    while (e + 1 < 128 && bits[e + 1] === want) e++;
    if (e === k) s += esc(k, true);
    else if (e === k + 1) s += esc(k, true) + esc(e, true);
    else s += esc(k, true) + "-" + esc(e, true);
    k = e;
  }
  return s;
}

const JS_SETS: Array<[string, (k: number) => boolean]> = [
  ["\\w", isWordCode],
  ["\\d", (k) => k >= 48 && k <= 57],
  ["\\s", (k) => k === 32 || (k >= 9 && k <= 13)],
];
/** The ASCII reading of a set: its ASCII characters as a class (or an escape). */
function asciiSource(bits: Uint8Array, portable: boolean): string {
  let n = 0;
  for (let k = 0; k < 128; k++) n += bits[k]!;
  if (n === 0) return "[]";
  if (n === 1) return esc(bits.indexOf(1), false);
  // (portable: the same in the Unicode reading, so only escapes that stay ASCII there)
  if (portable) {
    // (`\w` and `\d` are ASCII's in either reading without the `i` flag; a set that has `k` or `s`
    // with it isn't portable)
    for (const [name, f] of JS_SETS.slice(0, 2))
      if (bits.every((b, k) => !!b === f(k))) return name;
    return "[" + ranges(bits, 1) + "]";
  }
  if (n === 128) return "[\\s\\S]";
  for (const [name, f] of JS_SETS) {
    let same = true;
    let comp = true;
    for (let k = 0; k < 128; k++) {
      if (!!bits[k] !== f(k)) same = false;
      if (!!bits[k] === f(k)) comp = false;
    }
    if (same) return name;
    if (comp) return name.toUpperCase();
  }
  if (n === 127 && !bits[10]) return "[^\\n]";
  return n > 64 ? "[^" + ranges(bits, 0) + "]" : "[" + ranges(bits, 1) + "]";
}

/** A class of the Unicode reading: its contents (when they fit in a class) and as an expression. */
interface UClass {
  inner: string | undefined;
  expr: string;
  word: boolean;
  nonWord: boolean;
}

/** Other cases of the ASCII letters in a range (for a case-insensitive class read without `i`). */
function caseVariants(lo: number, hi: number): string {
  let s = "";
  const add = (a: number, b: number, d: number) => {
    const x = Math.max(lo, a);
    const y = Math.min(hi, b);
    if (x <= y) s += esc(x + d, true) + (y > x ? "-" + esc(y + d, true) : "");
  };
  add(65, 90, 32);
  add(97, 122, -32);
  // (other characters: those of a range up to 0x3000 long, each one's simple case mappings)
  for (let c = Math.max(lo, 128); c <= hi && c - lo <= 0x3000 && !asciiVariants; c++) {
    const ch = String.fromCodePoint(c);
    for (const v of [ch.toLowerCase(), ch.toUpperCase()])
      if (v !== ch && [...v].length === 1) s += esc(v.codePointAt(0)!, true);
  }
  return s;
}

function classU(n: ONode, ctx: Ctx, wantCi: boolean): UClass {
  const wrap = (inner: string, neg = false): UClass => ({
    inner: neg ? undefined : inner,
    expr: "[" + (neg ? "^" : "") + inner + "]",
    word: false,
    nonWord: false,
  });
  switch (n.type) {
    case "Character": {
      let inner = esc(n.value, true);
      if (wantCi) inner += caseVariants(n.value, n.value);
      const single = inner === esc(n.value, true);
      return {
        inner,
        expr: single ? esc(n.value, false) : "[" + inner + "]",
        word: n.value < 128 && isWordCode(n.value),
        nonWord: n.value < 128 && !isWordCode(n.value),
      };
    }
    case "CharacterClassRange": {
      let inner = esc(n.min.value, true) + "-" + esc(n.max.value, true);
      if (wantCi) inner += caseVariants(n.min.value, n.max.value);
      return wrap(inner);
    }
    case "CharacterSet": {
      const neg = !!n.negate;
      switch (n.kind) {
        case "digit":
          return { ...wrap(neg ? "\\P{Nd}" : "\\p{Nd}"), word: !neg };
        case "word":
          return { ...wrap(WORD_U, neg), word: !neg, nonWord: neg };
        case "space":
          return { ...wrap(neg ? "\\P{White_Space}" : SPACE_U), nonWord: !neg };
        case "hex":
          return { ...wrap("0-9A-Fa-f", neg), word: !neg };
        case "dot":
          return {
            inner: undefined,
            expr: ctx.dot ? "[\\s\\S]" : "[^\\n]",
            word: false,
            nonWord: false,
          };
        case "any":
          return { inner: undefined, expr: "[\\s\\S]", word: false, nonWord: false };
        case "newline":
          if (!neg) throw new Error("\\R in a class");
          return { inner: undefined, expr: "[^\\n]", word: false, nonWord: false };
        case "posix": {
          const v = n.value as string;
          let inner = POSIX_U[v];
          if (wantCi && (v === "upper" || v === "lower")) inner = "\\p{Lower}\\p{Upper}\\p{Lt}";
          if (v === "graph" || v === "print") {
            // (graph: no space, control, unassigned or surrogate)
            const g = "(?:(?=\\P{White_Space})(?=\\P{Cc})(?=\\P{Cn})\\P{Cs})";
            const pos = v === "graph" ? g : "(?:" + g + "|\\p{Zs})";
            return {
              inner: undefined,
              expr: neg ? "(?:(?!" + pos + ")[\\s\\S])" : pos,
              word: false,
              nonWord: false,
            };
          }
          if (inner === undefined) throw new Error("POSIX class " + v);
          const word = ["alnum", "alpha", "digit", "word", "upper", "lower", "xdigit"].includes(v);
          const nonWord = ["space", "blank", "cntrl"].includes(v);
          return {
            ...wrap(inner, neg),
            word: word && !neg,
            nonWord: (nonWord && !neg) || (word && neg && v === "word"),
          };
        }
        case "property": {
          const p = propertyU(n.value, neg);
          const w = !neg && /^\\p\{(L[ultmo]?|N[dlo]?|M[cne]?|Pc|Alphabetic|Alpha)\}$/.test(p);
          return { ...wrap(p), word: w };
        }
      }
      throw new Error("character set " + n.kind);
    }
    case "CharacterClass": {
      const kids = n.body.map((k: ONode) => classU(k, ctx, wantCi));
      if (n.kind === "intersection") {
        const parts = kids.map((k: UClass) => k.expr);
        const pos =
          "(?:" +
          parts
            .slice(0, -1)
            .map((p: string) => "(?=" + p + ")")
            .join("") +
          parts.at(-1) +
          ")";
        return {
          inner: undefined,
          expr: n.negate ? "(?:(?!" + pos + ")[\\s\\S])" : pos,
          word: !n.negate && kids.some((k: UClass) => k.word),
          nonWord: !n.negate && kids.some((k: UClass) => k.nonWord),
        };
      }
      const word = kids.length > 0 && kids.every((k: UClass) => k.word);
      const nonWord = kids.length > 0 && kids.every((k: UClass) => k.nonWord);
      if (kids.every((k: UClass) => k.inner !== undefined)) {
        const inner = kids.map((k: UClass) => k.inner).join("");
        if (!n.negate)
          return { inner, expr: kids.length === 0 ? "[]" : "[" + inner + "]", word, nonWord };
        return { inner: undefined, expr: "[^" + inner + "]", word: false, nonWord: false };
      }
      const plain = kids.filter((k: UClass) => k.inner !== undefined).map((k: UClass) => k.inner);
      const parts = [
        ...(plain.length ? ["[" + plain.join("") + "]"] : []),
        ...kids.filter((k: UClass) => k.inner === undefined).map((k: UClass) => k.expr),
      ];
      const union = "(?:" + parts.join("|") + ")";
      return n.negate
        ? { inner: undefined, expr: "(?:(?!" + union + ")[\\s\\S])", word: false, nonWord: false }
        : { inner: undefined, expr: union, word, nonWord };
    }
  }
  throw new Error("class item " + n.type);
}

/** A set node (a character, class or escape) in both readings. */
/** Thrown where a regex case-insensitive throughout can't do without the `i` flag. */
class KeepCiFlag extends Error {}

/** Code points case folding relates (their case mappings and they), and ASCII. */
let folding: string[] | undefined;
function foldingChars(): string[] {
  if (folding) return folding;
  const set = new Set<number>();
  for (let c = 0; c < 128; c++) set.add(c);
  for (let c = 128; c <= 0x10ffff; c++) {
    if (c >= 0xd800 && c <= 0xdfff) continue;
    const ch = String.fromCodePoint(c);
    const lo = ch.toLowerCase();
    const up = ch.toUpperCase();
    if (lo === ch && up === ch) continue;
    set.add(c);
    for (const v of [lo, up]) if ([...v].length === 1) set.add(v.codePointAt(0)!);
  }
  // (and those simple case folding maps that the case mappings don't show)
  for (const c of [
    0x1e9e, 0xdf, 0x130, 0x131, 0x3c2, 0x3c3, 0x3a3, 0x345, 0x3b9, 0x1fbe, 0x212a, 0x212b, 0x17f,
  ])
    set.add(c);
  return (folding = [...set].map((c) => String.fromCodePoint(c)));
}
const sameAsCi = new Map<string, boolean>();
/** Whether `x` (no `i` flag) matches what `base` matches with it (the `u` flag both). */
function matchesAsCi(x: string, base: string): boolean {
  const key = x + "\0" + base;
  let same = sameAsCi.get(key);
  if (same === undefined) {
    const a = new RegExp("^(?:" + x + ")$", "u");
    const b = new RegExp("^(?:" + base + ")$", "iu");
    same = foldingChars().every((ch) => a.test(ch) === b.test(ch));
    sameAsCi.set(key, same);
  }
  return same;
}

/**
 * A set's Unicode reading with its case variants spelled out (for a regex case-insensitive
 * throughout, without the `i` flag): the Kelvin sign and long s with `k` and `s`; checked against
 * the `i` flag's reading (else KeepCiFlag).
 */
function spelledOut(n: ONode, ctx: Ctx, bits: Uint8Array): UClass {
  // (ASCII letters' other cases where that is enough, as it is for most classes)
  asciiVariants = true;
  try {
    return spelledOutWith(n, ctx, bits);
  } catch (e) {
    if (!(e instanceof KeepCiFlag)) throw e;
  } finally {
    asciiVariants = false;
  }
  const c = spelledOutWith(n, ctx, bits);
  if (c.expr.length > classU(n, ctx, false).expr.length + 200) throw new KeepCiFlag();
  return c;
}
/** caseVariants: only ASCII letters'. */
let asciiVariants = false;
function spelledOutWith(n: ONode, ctx: Ctx, bits: Uint8Array): UClass {
  const c = classU(n, ctx, true);
  let expr = c.expr;
  // (a class that has `k` has the Kelvin sign too; a negated one that hasn't, neither)
  const k = !!(bits[75] || bits[107]);
  const s = !!(bits[83] || bits[115]);
  const neg = expr.startsWith("[^");
  const extra = (k !== neg ? "\\u212a" : "") + (s !== neg ? "\\u017f" : "");
  if (extra) {
    if (neg) expr = "[^" + extra + expr.slice(2);
    else if (expr.startsWith("[") && expr.endsWith("]")) expr = expr.slice(0, -1) + extra + "]";
    else throw new KeepCiFlag();
  }
  if (!matchesAsCi(expr, classU(n, ctx, false).expr)) throw new KeepCiFlag();
  return { ...c, inner: undefined, expr };
}

function makeSet(n: ONode, ctx: Ctx, globalCi: boolean, spellOut = false): SetIR {
  // the ASCII reading: the characters the Unicode reading (case-insensitive as Oniguruma) matches
  const base = classU(n, ctx, false);
  const bits = evalSet(base.expr, ctx.ci);
  // the Unicode reading: case variants spelled out where only part of the regex is case-insensitive
  // (or where the whole regex is, without the `i` flag)
  const c = spellOut && ctx.ci ? spelledOut(n, ctx, bits) : classU(n, ctx, ctx.ci && !globalCi);
  // whether the Unicode reading can match beyond ASCII (from its source: properties, negations,
  // escapes of other characters; `k` and `s` with the `i` flag, as the Kelvin sign and long s)
  const ks = globalCi && ctx.ci && (bits[75] || bits[107] || bits[83] || bits[115]);
  const other = /\\[pPsSWDu]|\[\^|\(\?!|[^\0-\x7f]/.test(c.expr) || !!ks;
  const word =
    c.word || (!other && bits.every((b, k) => !b || isWordCode(k)) && bits.some((b) => b));
  const nonWord = c.nonWord || (!other && bits.every((b, k) => !b || !isWordCode(k)));
  let a: string;
  let u: string;
  if (!other) {
    // only ASCII characters: the same source for both readings
    a = u = asciiSource(bits, true);
    if (globalCi && n.type === "Character" && n.value < 128) a = u = esc(n.value, false);
  } else {
    a = asciiSource(bits, false);
    // (with the `i` flag on, a letter stands for both its cases)
    if (globalCi && n.type === "Character" && n.value < 128) a = esc(n.value, false);
    u = c.expr;
  }
  return { t: "set", bits, other, a, u, word, nonWord };
}

// ------------------------------------------------------------------------------------------------
// tree → IR

interface Groups {
  byNum: Map<number, ONode>;
  byName: Map<string, number[]>;
  root: ONode;
}

function collectGroups(root: ONode): Groups {
  const g: Groups = { byNum: new Map(), byName: new Map(), root };
  const walk = (n: ONode) => {
    if (!n || typeof n !== "object") return;
    if (n.type === "CapturingGroup") {
      g.byNum.set(n.number, n);
      if (n.name) {
        if (!g.byName.has(n.name)) g.byName.set(n.name, []);
        g.byName.get(n.name)!.push(n.number);
      }
    }
    if (Array.isArray(n.body)) n.body.forEach(walk);
    else if (n.body) walk(n.body);
  };
  walk(root);
  return g;
}

/** Isolated flags (`a(?i)b|c`): the rest of their group, its later alternatives included, as a flag group. */
function isolateFlags(alts: ONode[]): ONode[] {
  for (let i = 0; i < alts.length; i++) {
    const body: ONode[] = alts[i].body;
    const at = body.findIndex((x) => x.type === "Directive" && x.kind === "flags");
    if (at < 0) continue;
    const d = body[at];
    const rest = [{ type: "Alternative", body: body.slice(at + 1) }, ...alts.slice(i + 1)];
    const group = { type: "Group", flags: d.flags, body: rest };
    return [...alts.slice(0, i), { type: "Alternative", body: [...body.slice(0, at), group] }];
  }
  return alts;
}

function withFlags(ctx: Ctx, flags: any): Ctx {
  if (!flags) return ctx;
  const c = { ...ctx };
  if (flags.enable?.ignoreCase) c.ci = true;
  if (flags.disable?.ignoreCase) c.ci = false;
  if (flags.enable?.dotAll) c.dot = true;
  if (flags.disable?.dotAll) c.dot = false;
  return c;
}

class Builder {
  constructor(
    readonly groups: Groups,
    readonly keep: Set<number>,
    readonly globalCi: boolean,
    /** An end/while regex: its numbered back references are the begin's captures. */
    readonly endRefs: boolean,
    readonly beginMap: Map<number, number> | undefined,
  ) {}
  /** A set outside any case-insensitive part that the `i` flag would change (letters, properties). */
  cased = false;
  /** Case variants spelled out in place of the `i` flag (see spelledOut). */
  spellOut = false;
  /** `\K`s so far (each an empty group, Oniguruma group -1, -2, …). */
  keeps = 0;

  set(n: ONode, ctx: Ctx): SetIR {
    const s = makeSet(n, ctx, this.globalCi, this.spellOut);
    if (!ctx.ci && (s.other || s.bits.some((b, k) => b && /[A-Za-z]/.test(String.fromCharCode(k)))))
      this.cased = true;
    return s;
  }

  alts(alts: ONode[], ctx: Ctx): IR {
    alts = isolateFlags(alts);
    const out = alts.map((a) => this.seq(a.body, ctx));
    return out.length === 1 ? out[0]! : { t: "alt", alts: out };
  }

  seq(items: ONode[], ctx: Ctx): IR {
    return { t: "seq", items: items.map((x) => this.node(x, ctx)) };
  }

  node(n: ONode, ctx: Ctx): IR {
    switch (n.type) {
      case "Character":
        if (this.endRefs && n.value >= 0xf0000 && n.value < 0xf0100) {
          if (!ctx.ci) this.cased = true;
          // (the begin's text, compared case-insensitively: by the `i` flag)
          else if (this.spellOut) throw new KeepCiFlag();
          return { t: "ph", n: n.value - 0xf0000, ci: ctx.ci };
        }
        return this.set(n, ctx);
      case "CharacterClass":
        return this.set(n, ctx);
      case "CharacterSet":
        if (n.kind === "newline" && !n.negate) return { t: "newline" };
        return this.set(n, ctx);
      case "Assertion": {
        const k = {
          line_start: "^",
          line_end: "$",
          search_start: "G",
          string_start: "A",
          string_end: "z",
          string_end_newline: "Z",
          word_boundary: n.negate ? "B" : "b",
        }[n.kind as string] as any;
        if (!k) throw new Error("assertion " + n.kind);
        return { t: "assert", k };
      }
      case "Alternative":
        return this.seq(n.body, ctx);
      case "CapturingGroup": {
        const body = this.alts(n.body, ctx);
        if (ctx.call > 0 || !this.keep.has(n.number)) return { t: "group", body };
        return { t: "cap", onig: n.number, js: 0, body };
      }
      case "Group": {
        const c = withFlags(ctx, n.flags);
        const body = this.alts(n.body, c);
        if (n.atomic && !ctx.behind) return { t: "atomic", js: 0, body };
        return { t: "group", body };
      }
      case "LookaroundAssertion": {
        const behind = n.kind === "lookbehind";
        return {
          t: "look",
          behind,
          neg: n.negate,
          body: this.alts(n.body, { ...ctx, behind: ctx.behind || behind, look: true }),
        };
      }
      case "Quantifier": {
        let { min, max } = n;
        if (max === null || max === undefined) max = Infinity;
        let lazy = n.kind === "lazy";
        const poss = n.kind === "possessive";
        const body = this.node(n.body, max > 1 ? { ...ctx, rep: true } : ctx);
        if (lazy && min === max) {
          // Oniguruma's `a{n}?` is `(?:a{n})?`
          lazy = false;
          return {
            t: "rep",
            body: { t: "rep", body, min, max, lazy: false, poss: false },
            min: 0,
            max: 1,
            lazy,
            poss,
          };
        }
        return { t: "rep", body, min, max, lazy, poss };
      }
      case "Backreference": {
        // (a backreference compares case-insensitively under the `i` flag)
        if (!ctx.ci) this.cased = true;
        else if (this.spellOut) throw new KeepCiFlag();
        if (typeof n.ref === "number") return { t: "bref", onig: [n.ref] };
        const nums = this.groups.byName.get(n.ref);
        if (!nums) throw new Error("backreference to " + n.ref);
        return { t: "bref", onig: nums };
      }
      case "Subroutine": {
        const key = String(n.ref);
        const depth = ctx.calls.filter((c) => c === key).length;
        if (depth >= 3)
          return {
            t: "set",
            bits: new Uint8Array(128),
            other: false,
            a: "[]",
            u: "[]",
            word: false,
            nonWord: false,
          };
        let target: ONode;
        if (n.ref === 0) target = this.groups.root;
        else if (typeof n.ref === "number") target = this.groups.byNum.get(n.ref);
        else target = this.groups.byNum.get(this.groups.byName.get(n.ref)![0]!);
        const c: Ctx = { ...ctx, call: ctx.call + 1, calls: [...ctx.calls, key] };
        return { t: "group", body: this.alts(target.body, c) };
      }
      case "AbsenceFunction":
        return { t: "absent", body: this.alts(n.body, { ...ctx, look: true }) };
      case "Directive":
        if (n.kind === "flags") return { t: "seq", items: [] };
        if (n.kind === "keep") {
          // `\K`: an empty group where the match is to start (the engine moves its start there);
          // passed once at most (Oniguruma keeps a repeat's earlier `\K` when the last iteration
          // skips it, JS doesn't), and not in a lookaround
          if (ctx.rep || ctx.look || ctx.call > 0) throw new Error("\\K in a repeat or lookaround");
          return { t: "cap", onig: -++this.keeps, js: 0, body: { t: "seq", items: [] } };
        }
        throw new Error("directive " + n.kind);
    }
    throw new Error("node " + n.type);
  }
}

/** JS group numbers: Oniguruma's kept groups and the atomic groups' hidden ones, in source order. */
function number(ir: IR, map: Map<number, number>, next = { n: 0 }): void {
  switch (ir.t) {
    case "cap":
      ir.js = ++next.n;
      map.set(ir.onig, ir.js);
      number(ir.body, map, next);
      return;
    case "atomic":
      ir.js = ++next.n;
      number(ir.body, map, next);
      return;
    case "seq":
      ir.items.forEach((x) => number(x, map, next));
      return;
    case "alt":
      ir.alts.forEach((x) => number(x, map, next));
      return;
    case "group":
    case "rep":
    case "look":
    case "absent":
      number(ir.body, map, next);
      return;
  }
}

// ------------------------------------------------------------------------------------------------
// IR → JS source (both readings)

const MARK_A = "\uE000";
const MARK_U = "\uE001";
const MARK_END = "\uE002";
const W_U = "[" + WORD_U + "]";
/**
 * Pairs of readings common enough for a character of their own (U+E005 on, in this order): the
 * engine has the same list (READINGS in src/textmate/engine.ts).
 */
export const READINGS: ReadonlyArray<readonly [string, string]> = [
  ["\\b", `(?:(?<=${W_U})(?!${W_U})|(?<!${W_U})(?=${W_U}))`],
  ["\\B", `(?:(?<=${W_U})(?=${W_U})|(?<!${W_U})(?!${W_U}))`],
  ["\\b", `(?<!${W_U})`],
  ["\\b", `(?<=${W_U})`],
  ["\\b", `(?!${W_U})`],
  ["\\b", `(?=${W_U})`],
  ["\\B", `(?!(?<!${W_U}))`],
  ["\\B", `(?!(?<=${W_U}))`],
  ["\\B", `(?!(?!${W_U}))`],
  ["\\B", `(?!(?=${W_U}))`],
  ["\\w", W_U],
  ["\\W", "[^" + WORD_U + "]"],
  ["\\s", SPACE_U],
  ["\\S", "\\P{White_Space}"],
  ["\\d", "\\p{Nd}"],
  ["\\D", "\\P{Nd}"],
];
const readingIds = new Map(
  READINGS.map(([a, u], k) => [a + "\0" + u, String.fromCharCode(0xe005 + k)]),
);
const both = (a: string, u: string) =>
  a === u ? a : (readingIds.get(a + "\0" + u) ?? MARK_A + a + MARK_U + u + MARK_END);

function isZeroWidth(ir: IR): boolean {
  return ir.t === "assert" || ir.t === "look" || (ir.t === "seq" && ir.items.every(isZeroWidth));
}

function emit(ir: IR, map: Map<number, number>): string {
  switch (ir.t) {
    case "set":
      return both(ir.a, ir.u);
    case "newline":
      return "(?:\\r\\n|[\\n\\v\\f\\r" + MARK_A + MARK_U + "\\x85\\u2028\\u2029" + MARK_END + "])";
    case "seq": {
      let s = "";
      for (let k = 0; k < ir.items.length; k++) {
        const x = ir.items[k]!;
        if (x.t === "assert" && (x.k === "b" || x.k === "B")) s += boundary(ir.items, k, x.k);
        else s += emit(x, map);
      }
      return s;
    }
    case "alt":
      return ir.alts.map((a) => emit(a, map)).join("|");
    case "cap":
      return "(" + emit(ir.body, map) + ")";
    case "group":
      return "(?:" + emit(ir.body, map) + ")";
    case "atomic":
      return "(?:(?=(" + emit(ir.body, map) + "))\\" + ir.js + ")";
    case "look":
      return "(?" + (ir.behind ? "<" : "") + (ir.neg ? "!" : "=") + emit(ir.body, map) + ")";
    case "absent":
      return "(?:(?!" + emit(ir.body, map) + ")[\\s\\S])*";
    case "assert":
      switch (ir.k) {
        case "^":
          // the line's start (the only line break is the line's last character, and Oniguruma's
          // `^` doesn't match after a line break at the end)
          return "(?<![\\s\\S])";
        case "$":
          // before a line break or at the end (not before `\r`, as JS's `$` with `m`)
          return "(?![^\\n])";
        case "G":
          return "\uE003";
        case "A":
          return "\uE004";
        case "z":
          // vscode-textmate reads `\z` as `$(?!\n)(?<!\n)`: the end, not right after the line break
          return "(?![\\s\\S])(?<!\\n)";
        case "Z":
          return "(?=\\n?(?![\\s\\S]))";
        default:
          return both(ir.k === "b" ? "\\b" : "\\B", ir.k === "b" ? B_U : NB_U);
      }
    case "bref": {
      const js = ir.onig.map((o) => map.get(o)).filter((x) => x !== undefined);
      if (!js.length) return "";
      return js.length === 1
        ? "(?:\\" + js[0] + ")"
        : "(?:" + js.map((j) => "\\" + j).join("|") + ")";
    }
    case "ph":
      return String.fromCharCode(0xe100 + ir.n + (ir.ci ? 0x40 : 0));
    case "rep": {
      if (isZeroWidth(ir.body)) return ir.min === 0 ? "" : emit(ir.body, map);
      const q =
        ir.min === 0 && ir.max === Infinity
          ? "*"
          : ir.min === 1 && ir.max === Infinity
            ? "+"
            : ir.min === 0 && ir.max === 1
              ? "?"
              : ir.max === Infinity
                ? `{${ir.min},}`
                : ir.min === ir.max
                  ? `{${ir.min}}`
                  : `{${ir.min},${ir.max}}`;
      const inner = emit(ir.body, map);
      const atom =
        ir.body.t === "set" ||
        ir.body.t === "cap" ||
        ir.body.t === "group" ||
        ir.body.t === "atomic" ||
        ir.body.t === "newline"
          ? inner
          : "(?:" + inner + ")";
      if (ir.poss) {
        // a possessive repeat of one character set, unbounded: as many as there are (none may follow)
        if (ir.body.t === "set" && ir.max === Infinity) return atom + q + "(?!" + atom + ")";
        throw new Error("possessive repeat (emulated as atomic by the caller)");
      }
      return atom + q + (ir.lazy ? "?" : "");
    }
  }
}
const B_U = `(?:(?<=${W_U})(?!${W_U})|(?<!${W_U})(?=${W_U}))`;
const NB_U = `(?:(?<=${W_U})(?=${W_U})|(?<!${W_U})(?!${W_U}))`;

/** `\b` / `\B` in a sequence: in the Unicode reading by one side where the neighbour decides. */
function boundary(items: IR[], k: number, kind: "b" | "B"): string {
  const after = firstOf(items.slice(k + 1));
  const before = lastOf(items.slice(0, k));
  let u: string;
  if (after?.word) u = `(?<!${W_U})`;
  else if (after?.nonWord) u = `(?<=${W_U})`;
  else if (before?.word) u = `(?!${W_U})`;
  else if (before?.nonWord) u = `(?=${W_U})`;
  else return both(kind === "b" ? "\\b" : "\\B", kind === "b" ? B_U : NB_U);
  if (kind === "B") u = `(?!${u})`;
  return both(kind === "b" ? "\\b" : "\\B", u);
}
/** The set that must come first in a sequence (if one character set does). */
function firstOf(items: IR[]): SetIR | undefined {
  return edgeOfItems(items, firstOf);
}
function lastOf(items: IR[]): SetIR | undefined {
  return edgeOfItems([...items].reverse(), lastOf);
}
/** The set at an edge of a sequence (items from that edge): past optional parts, those of each way. */
function edgeOfItems(items: IR[], of: (items: IR[]) => SetIR | undefined): SetIR | undefined {
  const sets: SetIR[] = [];
  for (const x of items) {
    const optional = x.t === "rep" && x.min === 0 && x.max > 0;
    const e = edgeOf(optional ? x.body : x, of);
    if (!e) return undefined;
    sets.push(e);
    if (!optional) {
      if (sets.length === 1) return e;
      const word = sets.every((s) => s.word);
      const nonWord = sets.every((s) => s.nonWord);
      if (!word && !nonWord) return undefined;
      return { t: "set", bits: new Uint8Array(128), other: false, a: "", u: "", word, nonWord };
    }
  }
  return undefined;
}
/** The set at an edge of a part (alternatives: one that is a word character in each, or not in each). */
function edgeOf(x: IR, of: (items: IR[]) => SetIR | undefined): SetIR | undefined {
  if (x.t === "set") return x;
  if (x.t === "rep" && x.min > 0) return edgeOf(x.body, of);
  if (x.t === "seq") return of(x.items);
  if (x.t === "cap" || x.t === "group") return edgeOf(x.body, of);
  if (x.t === "alt") {
    const sets = x.alts.map((a) => edgeOf(a, of));
    if (sets.some((s) => !s)) return undefined;
    const word = sets.every((s) => s!.word);
    const nonWord = sets.every((s) => s!.nonWord);
    if (!word && !nonWord) return undefined;
    return { t: "set", bits: new Uint8Array(128), other: false, a: "", u: "", word, nonWord };
  }
  return undefined;
}

/** Possessive repeats that aren't one set, as atomic groups (`(?>a*)`). */
function possessiveToAtomic(ir: IR): IR {
  const f = (x: IR): IR => {
    switch (x.t) {
      case "rep": {
        const r = { ...x, body: f(x.body) };
        if (r.poss && !(r.body.t === "set" && r.max === Infinity))
          return { t: "atomic", js: 0, body: { ...r, poss: false } };
        return r;
      }
      case "seq":
        return { ...x, items: x.items.map(f) };
      case "alt":
        return { ...x, alts: x.alts.map(f) };
      case "cap":
      case "group":
      case "atomic":
      case "look":
      case "absent":
        return { ...x, body: f(x.body) } as IR;
    }
    return x;
  };
  return f(ir);
}

// ------------------------------------------------------------------------------------------------
// what a match can start with

/** 0–127 ASCII, 128 any other character, 129 the end of the text. */
type Bits = Uint8Array;
const NB = 130;
const none = (): Bits => new Uint8Array(NB);
const anyBits = (): Bits => new Uint8Array(NB).fill(1);
const or = (a: Bits, b: Bits): Bits => a.map((x, k) => x | b[k]!);
const setBits = (s: SetIR): Bits => {
  const b = none();
  b.set(s.bits);
  b[128] = s.other ? 1 : 0;
  return b;
};
const SPACES = [9, 10, 11, 12, 13, 32];

interface First {
  bits: Bits;
  nullable: boolean;
}

/**
 * The characters a match can start with. `start`: at a line's start (`^` can match); `skipWs`: the
 * first past any spaces the match starts with.
 */
function first(ir: IR, start: boolean, skipWs = false): First {
  switch (ir.t) {
    case "set": {
      const b = setBits(ir);
      if (skipWs && SPACES.some((k) => b[k])) {
        const rest = b.slice();
        for (const k of SPACES) rest[k] = 0;
        return { bits: rest, nullable: true };
      }
      return { bits: b, nullable: false };
    }
    case "newline": {
      const b = none();
      for (const k of [10, 11, 12, 13]) b[k] = 1;
      b[128] = 1;
      return { bits: b, nullable: false };
    }
    case "assert":
      if (ir.k === "^" && !start) return { bits: none(), nullable: false };
      if (ir.k === "$" || ir.k === "z" || ir.k === "Z") {
        const b = none();
        b[10] = 1;
        b[129] = 1;
        return { bits: b, nullable: false };
      }
      return { bits: none(), nullable: true };
    case "seq": {
      let bits = none();
      for (const x of ir.items) {
        if (x.t === "look" && !x.behind && !x.neg) {
          const f = first(x.body, start, skipWs);
          if (!f.nullable) return { bits: or(bits, f.bits), nullable: false };
          continue;
        }
        const f = first(x, start, skipWs);
        bits = or(bits, f.bits);
        if (!f.nullable) return { bits, nullable: false };
      }
      return { bits, nullable: true };
    }
    case "alt": {
      let bits = none();
      let nullable = false;
      for (const a of ir.alts) {
        const f = first(a, start, skipWs);
        bits = or(bits, f.bits);
        nullable ||= f.nullable;
      }
      return { bits, nullable };
    }
    case "cap":
    case "group":
    case "atomic":
      return first(ir.body, start, skipWs);
    case "rep": {
      const f = first(ir.body, start, skipWs);
      return { bits: f.bits, nullable: f.nullable || ir.min === 0 };
    }
    case "look":
      return { bits: none(), nullable: true };
    case "bref":
    case "ph":
    case "absent":
      return { bits: anyBits(), nullable: true };
  }
}

/** Characters every match has (consumed, or in a lookahead): ASCII ones that are one character's sets. */
/** Letters, rarest first (in English text and in code). */
const RARE = "zqxjkvbpygfwmucldrhsnioate";

/**
 * What every match has: characters (one-character strings) and sets of a few ASCII characters (a
 * string of them, sorted) one of which it has; in lookaheads too (they look at the text from the
 * position on, as the engine checks these).
 */
function must(ir: IR, nl = false): Set<string> {
  switch (ir.t) {
    case "set": {
      // (U+0080 last: or any character other than ASCII; a line break only for `nl`: every line
      // has one)
      let chars = "";
      for (let k = 0; k < 128; k++) if (ir.bits[k]) chars += ascii(k);
      return chars.length >= 1 && chars.length <= 8 && (nl || !chars.includes("\n"))
        ? new Set([chars + (ir.other ? "\x80" : "")])
        : new Set();
    }
    case "seq": {
      const out = new Set<string>();
      for (const x of ir.items) for (const c of must(x, nl)) out.add(c);
      return out;
    }
    case "alt": {
      let out: Set<string> | undefined;
      // (and one of each alternative's smallest: their union)
      let union: string | undefined = "";
      for (const a of ir.alts) {
        const x = must(a, nl);
        out = out ? new Set([...out].filter((c) => x.has(c))) : x;
        const least = [...x].sort((p, q) => p.length - q.length)[0];
        union = union === undefined || least === undefined ? undefined : union + least;
      }
      if (out && union) {
        const u = [...new Set(union)].sort().join("");
        if (u.replace("\x80", "").length <= 8) out.add(u);
      }
      return out ?? new Set();
    }
    case "cap":
    case "group":
    case "atomic":
      return must(ir.body, nl);
    case "rep":
      return ir.min > 0 ? must(ir.body, nl) : new Set();
    case "look":
      return !ir.behind && !ir.neg ? must(ir.body, nl) : new Set();
  }
  return new Set();
}

/** A set's rank for the engine's check: fewer characters first, then rarer ones. */
const setRank = (c: string) =>
  c.length * 100 + Math.min(...[...c].map((x) => Math.max(0, RARE.indexOf(x.toLowerCase()))));

/** For a regex starting with a lookbehind of one character: the characters allowed before. */
function before(ir: IR): Bits | undefined {
  const items = ir.t === "seq" ? ir.items : [ir];
  for (const x of items) {
    if (x.t === "assert" && x.k !== "^") continue;
    if (x.t === "look" && x.neg) continue;
    if (x.t === "look" && x.behind && !x.neg) {
      const s = lastSet(x.body);
      return s ? setBits(s) : undefined;
    }
    return undefined;
  }
  return undefined;
}
function lastSet(ir: IR): SetIR | undefined {
  if (ir.t === "set") return ir;
  if (ir.t === "seq") {
    for (let k = ir.items.length - 1; k >= 0; k--) {
      const x = ir.items[k]!;
      if (x.t === "assert" || (x.t === "look" && x.neg)) continue;
      return lastSet(x);
    }
    return undefined;
  }
  if (ir.t === "alt") {
    const sets = ir.alts.map(lastSet);
    if (sets.some((s) => !s)) return undefined;
    const bits = new Uint8Array(128);
    let other = false;
    for (const s of sets as SetIR[]) {
      for (let k = 0; k < 128; k++) bits[k] |= s.bits[k]!;
      other ||= s.other;
    }
    return { t: "set", bits, other, a: "", u: "", word: false, nonWord: false };
  }
  if (ir.t === "cap" || ir.t === "group") return lastSet(ir.body);
  if (ir.t === "rep" && ir.min > 0) return lastSet(ir.body);
  return undefined;
}

/**
 * The sequences of `n` character sets every match starts with (zero-width parts skipped), when there
 * are few enough of them and every match is that long: for keyword lists, what the second
 * character can be (most positions where a keyword's first letter is fail there, without running
 * the regex: and its regex isn't compiled until one does).
 */
function prefixes(items: IR[], n: number, budget = { left: 400 }): SetIR[][] | undefined {
  if (n === 0) return [[]];
  if (--budget.left < 0) return undefined;
  if (!items.length) return undefined;
  const [head, ...rest] = items as [IR, ...IR[]];
  switch (head.t) {
    case "assert":
    case "look":
      return prefixes(rest, n, budget);
    case "set": {
      const tails = prefixes(rest, n - 1, budget);
      return tails?.map((t) => [head, ...t]);
    }
    case "seq":
      return prefixes([...head.items, ...rest], n, budget);
    case "cap":
    case "group":
    case "atomic":
      return prefixes([head.body, ...rest], n, budget);
    case "alt": {
      const out: SetIR[][] = [];
      for (const a of head.alts) {
        const p = prefixes([a, ...rest], n, budget);
        if (!p) return undefined;
        out.push(...p);
      }
      return out;
    }
    case "rep": {
      if (head.max === 0) return prefixes(rest, n, budget);
      const once: IR =
        head.max === 1 ? head.body : { ...head, min: Math.max(0, head.min - 1), max: head.max - 1 };
      const taken = prefixes([head.body, ...(head.max === 1 ? [] : [once]), ...rest], n, budget);
      if (head.min > 0) return taken;
      const skipped = prefixes(rest, n, budget);
      return taken && skipped ? [...taken, ...skipped] : undefined;
    }
  }
  return undefined;
}
function secondOf(ir: IR): Bits | undefined {
  const p = prefixes([ir], 2);
  if (!p || !p.length || p.some((x) => x[0]!.other)) return undefined;
  const b = none();
  for (const [, s] of p) {
    for (let k = 0; k < 128; k++) b[k] |= s!.bits[k]!;
    if (s!.other) b[128] = 1;
  }
  let n = 0;
  for (let k = 0; k < 129; k++) n += b[k]!;
  return n > 60 ? undefined : b;
}

/** The most characters a part matches (Infinity: no bound). */
function maxLength(ir: IR): number {
  switch (ir.t) {
    case "set":
    case "newline":
      return 1;
    case "seq":
      return ir.items.reduce((a, x) => a + maxLength(x), 0);
    case "alt":
      return Math.max(0, ...ir.alts.map(maxLength));
    case "cap":
    case "group":
    case "atomic":
      return maxLength(ir.body);
    case "rep": {
      const m = maxLength(ir.body);
      return m === 0 ? 0 : ir.max === Infinity ? Infinity : m * ir.max;
    }
    case "look":
    case "assert":
      return 0;
  }
  return Infinity;
}
/**
 * How many characters before where it is a part can look at: its lookbehinds' (and `\b`'s, `^`'s:
 * one). (Where the line is ASCII from there on, the regex's ASCII reading is the Unicode one's.)
 */
function reach(ir: IR): number {
  switch (ir.t) {
    case "assert":
      return ir.k === "G" ? 0 : 1;
    case "look":
      return ir.behind ? maxLength(ir.body) + reach(ir.body) : reach(ir.body);
    case "seq":
      return Math.max(0, ...ir.items.map(reach));
    case "alt":
      return Math.max(0, ...ir.alts.map(reach));
    case "cap":
    case "group":
    case "atomic":
    case "rep":
    case "absent":
      return reach(ir.body);
  }
  return 0;
}

/**
 * A test of one character at a regex's start: 0 the one before (a lookbehind), 1 the one at the
 * position (a lookahead) is (`neg`: isn't) in a set (ASCII characters as 32 hex digits, the Unicode
 * reading's class for others); 2 `\b`, 3 `\B` (by Unicode's word characters).
 */
export type LeadGuard = [kind: 0 | 1 | 2 | 3, neg: 0 | 1, bits: string, other: string];

/**
 * The tests of one character a regex starts with, for the engine to check (a Unicode class in a
 * lookaround costs V8 a lot to compile, in each regex it is in; the engine compiles each class
 * once): the regex without them.
 */
function leadOf(
  ir: IR,
  map: Map<number, number>,
  flags0: string,
): { guards: LeadGuard[]; src: string; flags: string } | undefined {
  const flatten = (x: IR, items: IR[] = []): IR[] => {
    if (x.t === "seq") x.items.forEach((y) => flatten(y, items));
    else if (x.t === "group" && x.body.t === "seq") flatten(x.body, items);
    else items.push(x);
    return items;
  };
  /** The test an item is, if it is one. */
  const guardOf = (x: IR): LeadGuard | undefined => {
    while (x.t === "group" && x.body.t !== "seq") x = x.body;
    if (x.t === "assert" && (x.k === "b" || x.k === "B")) return [x.k === "b" ? 2 : 3, 0, "", ""];
    if (x.t === "look") {
      let body = x.body;
      while ((body.t === "seq" && body.items.length === 1) || body.t === "group")
        body = body.t === "seq" ? body.items[0]! : (body as { body: IR }).body;
      if (body.t === "set")
        return [x.behind ? 0 : 1, x.neg ? 1 : 0, hex128(body.bits), body.other ? body.u : ""];
    }
    return undefined;
  };
  const items = flatten(ir);
  const guards: LeadGuard[] = [];
  let i = 0;
  for (let g; i < items.length && (g = guardOf(items[i]!)); i++) guards.push(g);
  // then alternatives that all start with the same tests: `(?:\bif…|\belse…)` as `\b(?:if…|else…)`
  let next = items[i];
  while (next?.t === "group" && next.body.t === "alt") next = next.body;
  if (next?.t === "alt") {
    const alts = next.alts.map((a) => flatten(a));
    let n = 0;
    for (;;) {
      const g = alts[0]![n] && guardOf(alts[0]![n]!);
      const key = g && JSON.stringify(g);
      if (!key || !alts.every((a) => a[n] && JSON.stringify(guardOf(a[n]!)) === key)) break;
      guards.push(g);
      n++;
    }
    if (n)
      items[i] = {
        t: "group",
        body: { t: "alt", alts: alts.map((a) => ({ t: "seq", items: a.slice(n) })) },
      };
  }
  if (!guards.length) return undefined;
  const rest: IR = { t: "seq", items: items.slice(i) };
  const lb = reach(rest);
  return {
    guards,
    src: emit(rest, map),
    flags: flags0 + (lb === 0 ? "" : lb === Infinity ? "<*" : "<" + lb),
  };
}

/** A regex that is only literal text (no case folding): that text. */
function literal(ir: IR): string | undefined {
  const items = ir.t === "seq" ? ir.items : [ir];
  let s = "";
  for (const x of items) {
    if (x.t !== "set") return undefined;
    let n = 0;
    let c = -1;
    for (let k = 0; k < 128; k++)
      if (x.bits[k]) {
        n++;
        c = k;
      }
    if (n !== 1 || x.other) return undefined;
    s += ascii(c);
  }
  return s || undefined;
}

/** Characters as a hex string of 130 bits ("" for all). */
function encodeBits(b: Bits | undefined): string {
  if (!b || b.every((x) => x)) return "";
  let s = "";
  for (let k = 0; k < NB; k += 4)
    s += ((b[k]! | (b[k + 1]! << 1) | (b[k + 2]! << 2) | (b[k + 3]! << 3)) >>> 0).toString(16);
  return s;
}

// ------------------------------------------------------------------------------------------------
// keyword lists, matched without running the regex

/**
 * A guard of a keyword list: the character before (`b`) or after (`a`) the word is (`neg`: isn't)
 * one of a set (ASCII characters as 32 hex digits, the Unicode reading's class for the others, ""
 * when it has none).
 */
type KwGuard = [neg: 0 | 1, bits: string, other: string];
/**
 * A regex that is a list of words between guards (`\b(?:if|else|…)\b`, `(?<![-\w])(?:a|b)(?![-\w])`,
 * an optional literal before them, the words captured or not): the engine takes the word at the
 * position (the longest run of the characters a guard after them excludes, which the words are
 * made of: the only end any of them can have there) and looks it up. Alternatives that aren't
 * such words (`create\s+or\s+alter`) are regexes of their own, run (in order) where they come
 * before the word found: the first alternative that matches wins, as in the regex.
 */
export interface Keywords {
  /** Literal text before the words; optional (tried first, as a greedy `?`); its group. */
  pre: string;
  preOpt: 0 | 1;
  preCap: number;
  before: KwGuard[];
  /**
   * Each alternative's words (`,`-separated; lower case if case-insensitive: all of them with the
   * `i` flag, else those `fold` lists), "" for a regex of its own.
   */
  alts: string[];
  fold: number[];
  /** Those regexes: alternative, source (both readings, the guards after it in it), first characters. */
  irr: Array<[number, string, string]>;
  /** 1: case-insensitive (the `i` flag: the Kelvin sign and long s fold too). */
  ci: 0 | 1;
  /** The words' group (0: none). */
  cap: number;
  after: KwGuard[];
  /** The guard (in `after`) whose set the words are made of. */
  run: number;
  /** The regex's groups. */
  groups: number;
}

const hex128 = (bits: Uint8Array) => {
  let s = "";
  for (let k = 0; k < 128; k += 4)
    s += (bits[k]! | (bits[k + 1]! << 1) | (bits[k + 2]! << 2) | (bits[k + 3]! << 3)).toString(16);
  return s;
};
const WORD_BITS = Uint8Array.from({ length: 128 }, (_, k) => (isWordCode(k) ? 1 : 0));

/** Whether a set's Unicode reading matches other characters only by the Kelvin sign and long s (`i`). */
const onlyKs = (s: SetIR) =>
  !/\\[pPsSWDu]|\[\^|\(\?!|[^\0-\x7f]/.test(s.u.replace(/\\u212a|\\u017f/g, ""));

/** The strings a part of the regex matches (case-insensitive: lower case), if few and plain. */
function wordsOf(ir: IR, ci: boolean, budget: { left: number }): string[] | undefined {
  if (--budget.left < 0) return undefined;
  switch (ir.t) {
    case "set": {
      if (ir.other && !(ci && onlyKs(ir))) return undefined;
      const out = new Set<string>();
      for (let k = 0; k < 128; k++) {
        if (!ir.bits[k]) continue;
        const ch = ascii(k);
        if (ci && /[A-Za-z]/.test(ch)) {
          // (a letter stands for both its cases)
          if (!ir.bits[ch.toLowerCase().charCodeAt(0)] || !ir.bits[ch.toUpperCase().charCodeAt(0)])
            return undefined;
          out.add(ch.toLowerCase());
        } else out.add(ch);
      }
      return out.size ? [...out] : undefined;
    }
    case "seq": {
      let acc = [""];
      for (const x of ir.items) {
        const w = wordsOf(x, ci, budget);
        if (!w) return undefined;
        const next: string[] = [];
        for (const a of acc) for (const b of w) next.push(a + b);
        if (next.length > 20000) return undefined;
        acc = next;
      }
      return acc;
    }
    case "alt": {
      const out: string[] = [];
      for (const a of ir.alts) {
        const w = wordsOf(a, ci, budget);
        if (!w) return undefined;
        out.push(...w);
      }
      return out.length > 20000 ? undefined : out;
    }
    case "group":
      return wordsOf(ir.body, ci, budget);
    case "rep": {
      if (ir.poss || ir.max > 3) return undefined;
      const w = wordsOf(ir.body, ci, budget);
      if (!w) return undefined;
      let out: string[] = [];
      let acc = [""];
      for (let n = 0; n <= ir.max; n++) {
        if (n >= ir.min) out.push(...acc);
        if (n < ir.max) acc = acc.flatMap((a) => w.map((b) => a + b));
        if (out.length + acc.length > 20000) return undefined;
      }
      return out;
    }
  }
  return undefined;
}

/** A guard: `\b` (by the word next to it) or a lookaround of one set. */
function guardOf(x: IR, behind: boolean): KwGuard | "b" | undefined {
  if (x.t === "assert" && x.k === "b") return "b";
  if (x.t === "look" && x.body.t === "seq" && x.body.items.length === 1)
    return guardOf({ ...x, body: x.body.items[0]! }, behind);
  if (x.t === "look" && x.behind === behind && x.body.t === "set")
    return [x.neg ? 1 : 0, hex128(x.body.bits), x.body.other ? x.body.u : ""];
  if (x.t === "group" && x.body.t !== "seq") return guardOf(x.body, behind);
  return undefined;
}

/** Whether a part of the regex has groups, back references or placeholders. */
function hasGroups(ir: IR): boolean {
  switch (ir.t) {
    case "cap":
    case "atomic":
    case "bref":
    case "ph":
      return true;
    case "seq":
      return ir.items.some(hasGroups);
    case "alt":
      return ir.alts.some(hasGroups);
    case "group":
    case "rep":
    case "look":
    case "absent":
      return hasGroups(ir.body);
  }
  return false;
}

const bitOf = (hex: string, k: number) => (parseInt(hex[k >> 2]!, 16) >> (k & 3)) & 1;

function keywordsOf(
  ir: IR,
  ci: boolean,
  groups: number,
  map: Map<number, number>,
): Keywords | undefined {
  // the regex's items, non-capturing groups of a sequence spliced in
  const items: IR[] = [];
  const flat = (x: IR) => {
    if (x.t === "seq") x.items.forEach(flat);
    else if (x.t === "group" && x.body.t === "seq") flat(x.body);
    else items.push(x);
  };
  flat(ir);
  let i = 0;
  const kw: Keywords = {
    pre: "",
    preOpt: 0,
    preCap: 0,
    before: [],
    alts: [],
    fold: [],
    irr: [],
    ci: ci ? 1 : 0,
    cap: 0,
    after: [],
    run: -1,
    groups,
  };
  // a literal before (no letters: case doesn't matter), optional or not, captured or not
  const literalText = (x: IR): string | undefined => {
    const t = x.t === "cap" || x.t === "group" ? x.body : x;
    const lit = literal(t);
    return lit !== undefined && !/[A-Za-z]/.test(lit) ? lit : undefined;
  };
  {
    const x = items[0];
    if (x?.t === "rep" && x.min === 0 && x.max === 1 && !x.lazy && !x.poss) {
      const lit = literalText(x.body);
      if (lit !== undefined) {
        kw.pre = lit;
        kw.preOpt = 1;
        kw.preCap = x.body.t === "cap" ? x.body.js : 0;
        i++;
      }
    } else if (x && (x.t === "cap" || x.t === "set") && items.length > 1) {
      const lit = literalText(x);
      if (lit !== undefined) {
        kw.pre = lit;
        kw.preCap = x.t === "cap" ? x.js : 0;
        i++;
      }
    }
  }
  const before: Array<KwGuard | "b"> = [];
  for (let g; i < items.length && (g = guardOf(items[i]!, true)); i++) before.push(g);
  const wordPart = items[i++];
  if (!wordPart) return undefined;
  const afterItems = items.slice(i);
  const after: Array<KwGuard | "b"> = [];
  for (const x of afterItems) {
    const g = guardOf(x, false);
    if (!g) return undefined;
    after.push(g);
  }
  if (!after.length) return undefined;
  let body = wordPart;
  if (body.t === "cap") {
    kw.cap = body.js;
    body = body.body;
  }
  while (body.t === "group" && body.body.t !== "seq") body = body.body;
  const W: KwGuard = [1, hex128(WORD_BITS), W_U];
  // the set the words are made of: the first guard after that excludes characters
  const runSet = after.find((g) => g === "b" || g[0] === 1)!;
  if (!runSet) return undefined;
  const runBits = runSet === "b" ? W[1] : runSet[1];
  const alternatives = body.t === "alt" ? body.alts : [body];
  const pure: string[][] = [];
  const firstWord = (k: number) => k < 128 && isWordCode(k);
  for (const [n, alt] of alternatives.entries()) {
    if (hasGroups(alt)) return undefined;
    // (case-insensitive where every letter is in both cases: lower case, looked up folded)
    let words = wordsOf(alt, true, { left: 100_000 });
    if (words && !ci) kw.fold.push(n);
    if (!words && !ci) {
      words = wordsOf(alt, false, { left: 100_000 });
      if (words && words.length > 64 * alternatives.length) words = undefined;
    }
    if (
      words &&
      words.length &&
      !words.includes("") &&
      words.every((w) => [...w].every((ch) => bitOf(runBits, ch.charCodeAt(0)) === 1))
    ) {
      pure.push(words);
      kw.alts.push(words.join(","));
      continue;
    }
    // a regex of its own: the alternative and the guards after it
    const f = first(alt, false);
    if (f.nullable || f.bits[129]) return undefined;
    if (before.includes("b") && f.bits.some((b, k) => b && !firstWord(k))) return undefined;
    const src = "(?:" + emit(alt, map) + ")" + emit({ t: "seq", items: afterItems }, map);
    kw.irr.push([n, src, encodeBits(f.bits)]);
    kw.alts.push("");
  }
  if (!pure.length || kw.irr.length > 16) return undefined;
  const all = pure.flat();
  // `\b` before / after: by the word next to it
  for (const g of before) {
    if (g !== "b") kw.before.push(g);
    else if (all.every((w) => firstWord(w.charCodeAt(0)))) kw.before.push(W);
    else return undefined;
  }
  for (const g of after) {
    if (g !== "b") kw.after.push(g);
    else if (all.every((w) => firstWord(w.charCodeAt(w.length - 1)))) kw.after.push(W);
    else return undefined;
  }
  kw.run = after.indexOf(runSet);
  return kw;
}

// ------------------------------------------------------------------------------------------------

export interface JsRegex {
  /** The source (both readings, see above). */
  src: string;
  /**
   * `i`: case-insensitive throughout; `G`/`A`: has `\G`/`\A`; `B`: back references to the begin;
   * `K3.5`: `\K` at these (empty) JS groups, the match starting at the last one that took part;
   * `<n`: looks at most n characters before where it starts (`<*`: any number; none: 0).
   */
  flags: string;
  /** Oniguruma group → JS group. */
  groups: Map<number, number>;
  /** Encoded character sets: first characters (away from / at a line's start), past spaces, before. */
  first: string;
  firstAtStart: string;
  ws: string;
  prev: string;
  /**
   * ASCII characters every match has (then, each after U+0000, sets it has one of; then, after
   * U+E200, a set with a line break in it that it has one of).
   */
  req: string;
  /** Literal text (the whole regex). */
  lit: string | undefined;
  /** Encoded: the characters a match's second character can be ("" for any). */
  second: string;
  /** A list of words: matched by looking the word up (see Keywords). */
  kw: Keywords | undefined;
  /**
   * Zero-width tests at its start that look at one character, before or at the position (`\b`,
   * `(?<![\w$])`), checked by the engine: the source and flags without them (see leadOf).
   */
  lead: { guards: LeadGuard[]; src: string; flags: string } | undefined;
  /** The regex, with each reading expanded (to check that it compiles). */
  test: string[];
}

const PARSE = {
  rules: { captureGroup: true },
  skipBackrefValidation: true,
  skipLookbehindValidation: true,
  skipPropertyNameValidation: true,
} as const;

/**
 * Translates an Oniguruma regex. `keep`: the groups something reads (captures, names, back
 * references); `endOf`: for an end/while regex, its begin's group map (its numbered back references
 * are the begin's captures, put in as text when the begin matches).
 */
export function translate(src: string, keep: Set<number>, endOf?: Map<number, number>): JsRegex {
  let onig = src;
  if (endOf) {
    // vscode-textmate replaces `\1` in an end's source with the begin's (escaped) capture before
    // compiling it: a stand-in character here (a code point no grammar uses)
    onig = onig.replace(
      /\\(\d+)/g,
      (_, d) => "\\x{" + (0xf0000 + (endOf.get(Number(d)) ?? 0xff)).toString(16) + "}",
    );
  }
  const ast = parse(onig, PARSE as any);
  const groups = collectGroups(ast);
  // backreferences inside the regex keep their groups
  const k2 = new Set(keep);
  (function refs(n: ONode) {
    if (!n || typeof n !== "object") return;
    if (n.type === "Backreference") {
      if (typeof n.ref === "number") k2.add(n.ref);
      else for (const g of groups.byName.get(n.ref) ?? []) k2.add(g);
    }
    if (Array.isArray(n.body)) n.body.forEach(refs);
    else if (n.body) refs(n.body);
  })(ast);
  for (const g of [...k2]) if (!groups.byNum.has(g)) k2.delete(g);
  // a regex case-insensitive throughout: the `i` flag (`(?i)` first, no `(?-i)` anywhere)
  // case-insensitive where it matters (every set with letters is in a case-insensitive part, as in
  // `(?i)…` or `(?i:…)` around it all): the `i` flag, no case variants spelled out
  const ctx0: Ctx = { ci: false, dot: false, behind: false, call: 0, calls: [] };
  let b = new Builder(groups, k2, false, !!endOf, endOf);
  let ir = b.alts(ast.body, ctx0);
  const anyCi = /\(\?[a-z]*i/.test(src);
  const globalCi = anyCi && !b.cased;
  // case-insensitive throughout: its letters' cases spelled out, without the `i` flag (V8 compiles
  // a case-insensitive regex several times slower: twice in the ASCII reading, four times with
  // Unicode's classes), where that reads the same; else the `i` flag
  let iFlag = false;
  if (globalCi) {
    try {
      b = new Builder(groups, k2, false, !!endOf, endOf);
      b.spellOut = true;
      ir = b.alts(ast.body, { ...ctx0, ci: true });
    } catch (e) {
      if (!(e instanceof KeepCiFlag)) throw e;
      b = new Builder(groups, k2, true, !!endOf, endOf);
      ir = b.alts(ast.body, ctx0);
      iFlag = true;
    }
  }
  ir = possessiveToAtomic(ir);
  const map = new Map<number, number>();
  const counter = { n: 0 };
  number(ir, map, counter);
  const js = emit(ir, map);
  // `\K`s: their groups (the match starts at the last one that took part)
  const keeps: number[] = [];
  for (const [o, j] of map)
    if (o < 0) {
      keeps.push(j);
      map.delete(o);
    }
  const flags0 =
    (iFlag ? "i" : "") +
    (js.includes("\uE003") ? "G" : "") +
    (js.includes("\uE004") ? "A" : "") +
    (/[\uE100-\uE1FF]/.test(js) ? "B" : "") +
    (keeps.length ? "K" + keeps.sort((a, b) => a - b).join(".") : "");
  const lb = reach(ir);
  const flags = flags0 + (lb === 0 ? "" : lb === Infinity ? "<*" : "<" + lb);
  // both readings must compile
  const test = [readAs(js, false), readAs(js, true)];
  new RegExp(test[0]!, "dy" + (iFlag ? "i" : ""));
  new RegExp(test[1]!, "dyu" + (iFlag ? "i" : ""));
  const f = first(ir, false);
  const fs = first(ir, true);
  const ws = first(ir, true, true);
  const pb = before(ir);
  const needed = [...must(ir)].filter((c) => c !== "\n").sort();
  const exact = needed.filter((c) => c.length === 1 && c !== "\x80").join("");
  // (sets only where no character is needed as it is, the two that check most: a check that pays
  // where the regex would read far, as a lookahead for a word or a run of digits before a suffix)
  const sets = exact
    ? []
    : needed
        .filter((c) => c.length > 1 || c === "\x80")
        .sort((a, b) => setRank(a) - setRank(b))
        .slice(0, 2);
  // and a set with a line break in it (the line's own at its end) one of which it has: a long line's
  // window that ends before the line does has none, and the engine skips the regex where the window
  // has none of the others either (it would read to the window's end and fail, from each position)
  const nl = [...must(ir, true)]
    .filter((c) => c.includes("\n"))
    .sort((a, b) => setRank(a) - setRank(b))[0];
  const req = exact + sets.map((c) => "\0" + c).join("") + (nl ? "\uE200" + nl : "");
  const lead = flags0.includes("B") || keeps.length ? undefined : leadOf(ir, map, flags0);
  return {
    src: js,
    flags,
    lead,
    groups: map,
    first: f.nullable ? "" : encodeBits(f.bits),
    firstAtStart: fs.nullable ? "" : encodeBits(fs.bits),
    ws: ws.nullable ? "" : encodeBits(ws.bits),
    prev: encodeBits(pb),
    req,
    lit: globalCi || keeps.length ? undefined : literal(ir),
    second: encodeBits(secondOf(ir)),
    kw: flags0.replace("i", "") ? undefined : keywordsOf(ir, globalCi, counter.n, map),
    test,
  };
}

/** A translated source in one reading, `\G`/`\A` as matching, stand-ins as nothing (for checks). */
export function readAs(src: string, unicode: boolean): string {
  return src
    .replace(/\uE000([^\uE001]*)\uE001([^\uE002]*)\uE002/g, (_, a, u) => (unicode ? u : a))
    .replace(/[\uE005-\uE014]/g, (c) => READINGS[c.charCodeAt(0) - 0xe005]![unicode ? 1 : 0])
    .replace(/\uE003/g, "(?:)")
    .replace(/\uE004/g, "(?<![\\s\\S])")
    .replace(/[\uE100-\uE1FF]/g, "");
}
