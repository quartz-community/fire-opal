// Zig as Obsidian has it: prism-zig.js (prismjs 1.30.0), which no other component changes. Token
// types in Prism's order. `class-name`'s type patterns tokenize their text with Zig itself.
import {
  at,
  isBoundary,
  isDigit,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const CR = 0x0d;
const LF = 0x0a;

const KEYWORDS = [
  "align",
  "allowzero",
  "and",
  "anyframe",
  "anytype",
  "asm",
  "async",
  "await",
  "break",
  "cancel",
  "catch",
  "comptime",
  "const",
  "continue",
  "defer",
  "else",
  "enum",
  "errdefer",
  "error",
  "export",
  "extern",
  "fn",
  "for",
  "if",
  "inline",
  "linksection",
  "nakedcc",
  "noalias",
  "nosuspend",
  "null",
  "or",
  "orelse",
  "packed",
  "promise",
  "pub",
  "resume",
  "return",
  "stdcallcc",
  "struct",
  "suspend",
  "switch",
  "test",
  "threadlocal",
  "try",
  "undefined",
  "union",
  "unreachable",
  "usingnamespace",
  "var",
  "volatile",
  "while",
];
const KEYWORD_SET = new Set(KEYWORDS);
/** The longest keyword's length (`usingnamespace`). */
const KEYWORD_MAX = 14;

/** `anyerror|bool|c_u?(?:int|long|longlong|short)|…|void`, spelled out (whole words). */
const BUILTIN_TYPES = [
  "anyerror",
  "bool",
  ...["int", "long", "longlong", "short"].flatMap((t) => [`c_${t}`, `c_u${t}`]),
  "c_longdouble",
  "c_void",
  "comptime_float",
  "comptime_int",
  ...["16", "32", "64", "128"].map((n) => `f${n}`),
  ...["i", "u"].flatMap((p) => ["8", "16", "32", "64", "128", "size"].map((n) => p + n)),
  "noreturn",
  "type",
  "void",
];

const isHex = (c: number) =>
  (c >= 0x30 && c <= 0x39) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
const isSurrogate = (c: number) => c >= 0xd800 && c <= 0xdfff;

/** The end of the `\w*` run at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\b(?!\d)\w+` at a word start `i`, then `follows(end)`; whole words, leftmost. */
function wordThen(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let s = from; s < n; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordEnd(text, s + 1);
      // `\b` at `s`: only where the run starts (`from` may be inside one)
      if (!isWord(at(text, s - 1)) && !isDigit(text.charCodeAt(s)) && follows(text, e))
        return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

// ------------------------------------------------------------------------------------- comments

/** `\/\/[/!].*` */
const docComment: Matcher = (text, from) => {
  for (let s = text.indexOf("//", from); s >= 0; s = text.indexOf("//", s + 1)) {
    const c = at(text, s + 2);
    if (c === 0x2f || c === 0x21) return { index: s, length: nextLineEnd(text, s + 3) - s };
  }
  return null;
};

/** `\/{2}.*` */
const lineComment: Matcher = (text, from) => {
  const s = text.indexOf("//", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

// -------------------------------------------------------------------------------------- strings

/**
 * `(?:[^"\\\r\n]|\\.)*"` from `k` (after the opening quote): the end, or -1. A unit never starts
 * with `"`, so the first unescaped `"` closes it; a CR or LF, or a backslash before a line
 * terminator (U+2028 too: `.`) or the end, fails it. Independent of where the string started:
 * memoized.
 */
function stringBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "zig-string"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === QUOTE) return { done: j + 1 };
    if (c === BACKSLASH) {
      if (j + 1 >= text.length || isLineTerminator(text.charCodeAt(j + 1))) return { done: -1 };
      return j + 2;
    }
    return c === LF || c === CR ? { done: -1 } : j + 1;
  });
}

/** Whether `(^|[^\\@])` can end right before `t`, its group starting at `from` or later. */
function stringLookbehind(text: string, t: number, from: number): boolean {
  if (t === 0) return from === 0;
  if (t - 1 < from) return false;
  const c = text.charCodeAt(t - 1);
  return c !== BACKSLASH && c !== 0x40;
}

/**
 * `(^|[^\\@])c?"(?:[^"\\\r\n]|\\.)*"` (greedy). For a quote at `q`, the start `q - 2` (a `c` at
 * `q - 1` taken by `c?`) comes before `q - 1` (the `c`, if any, as the lookbehind character): the
 * token is `c"…"` when the character before the `c` allows it, else `"…"`.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringBodyEnd(text, q + 1);
    if (end < 0) continue;
    if (at(text, q - 1) === 0x63 && stringLookbehind(text, q - 1, from))
      return { index: q - 1, length: end - q + 1 };
    if (stringLookbehind(text, q, from)) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `([\r\n])([ \t]+c?\\{2}).*(?:(?:\r\n?|\n)\2.*)*` (greedy): lines that start with the same
 * indentation, `c` or not, and `\\`. Found by the `\\`: the indentation before it (and the `c`)
 * has to reach back to a CR or LF at `from` or later.
 */
const multilineString: Matcher = (text, from) => {
  for (
    let k = nextOccurrence(text, "\\\\", from);
    k >= 0;
    k = nextOccurrence(text, "\\\\", k + 1)
  ) {
    const j = at(text, k - 1) === 0x63 ? k - 1 : k;
    let p = j;
    while (p > from) {
      const c = text.charCodeAt(p - 1);
      if (c !== 0x20 && c !== 0x09) break;
      p--;
    }
    // at least one space or tab, then the line break before them
    if (p === j || p - 1 < from) continue;
    const nl = text.charCodeAt(p - 1);
    if (nl !== LF && nl !== CR) continue;
    const prefix = text.slice(p, k + 2);
    let end = nextLineEnd(text, k + 2);
    for (;;) {
      const c = at(text, end);
      let next: number;
      if (c === CR) next = at(text, end + 1) === LF ? end + 2 : end + 1;
      else if (c === LF) next = end + 1;
      else break;
      // `\r\n?` gives back the `\n`: `\2` can't start with it
      if (!text.startsWith(prefix, next)) break;
      end = nextLineEnd(text, next + prefix.length);
    }
    return { index: p, length: end - p };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- chars

/**
 * `(^|[^\\])'(?:[^'\\\r\n]|[\uD800-\uDFFF]{2}|\\(?:.|x[a-fA-F\d]{2}|u\{[a-fA-F\d]{1,6}\}))'`
 * at the quote `q`: the end, or -1. One unit, its alternatives in order (each then needs `'`).
 */
function charEnd(text: string, q: number): number {
  const c1 = at(text, q + 1);
  if (c1 < 0) return -1;
  if (c1 !== APOSTROPHE && c1 !== BACKSLASH && c1 !== CR && c1 !== LF) {
    if (at(text, q + 2) === APOSTROPHE) return q + 3;
  }
  if (isSurrogate(c1) && isSurrogate(at(text, q + 2)) && at(text, q + 3) === APOSTROPHE)
    return q + 4;
  if (c1 === BACKSLASH) {
    const c2 = at(text, q + 2);
    if (c2 >= 0 && !isLineTerminator(c2) && at(text, q + 3) === APOSTROPHE) return q + 4;
    if (
      c2 === 0x78 &&
      isHex(at(text, q + 3)) &&
      isHex(at(text, q + 4)) &&
      at(text, q + 5) === APOSTROPHE
    )
      return q + 6;
    if (c2 === 0x75 && at(text, q + 3) === 0x7b) {
      let k = q + 4;
      while (k < q + 10 && isHex(at(text, k))) k++;
      if (k > q + 4 && at(text, k) === 0x7d && at(text, k + 1) === APOSTROPHE) return k + 2;
    }
  }
  return -1;
}

/** `char` (greedy): the lookbehind is a character that isn't a backslash, or the start. */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    const end = charEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ---------------------------------------------------------------------------- builtins, labels

/** `\B@(?!\d)\w+(?=\s*\()` */
const builtin: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const c = at(text, s + 1);
    if (c < 0 || !isWord(c) || isDigit(c)) continue;
    const e = wordEnd(text, s + 2);
    if (at(text, skipSpace(text, e)) === 0x28) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `(\b(?:break|continue)\s*:\s*)\w+\b|\b(?!\d)\w+\b(?=\s*:\s*(?:\{|while\b))`: both alternatives
 * at each word start, the first one's token after its lookbehind.
 */
const label: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    const e = wordEnd(text, s + 1);
    if (!isWord(at(text, s - 1))) {
      const len = e - s;
      if (
        (len === 5 && text.startsWith("break", s)) ||
        (len === 8 && text.startsWith("continue", s))
      ) {
        const colon = skipSpace(text, e);
        if (at(text, colon) === 0x3a) {
          const u = skipSpace(text, colon + 1);
          if (isWord(at(text, u))) return { index: u, length: wordEnd(text, u + 1) - u };
        }
      }
      if (!isDigit(text.charCodeAt(s))) {
        const colon = skipSpace(text, e);
        if (at(text, colon) === 0x3a) {
          const r = skipSpace(text, colon + 1);
          if (at(text, r) === 0x7b || (text.startsWith("while", r) && isBoundary(text, r + 5)))
            return { index: s, length: e - s };
        }
      }
    }
    s = e;
  }
  return null;
};

// ------------------------------------------------------------------------------------ class-name

/** `(?=\s*=\s*(?:(?:extern|packed)\s+)?(?:enum|struct|union)\s*[({])` at `e` */
function containerFollows(text: string, e: number): boolean {
  const eq = skipSpace(text, e);
  if (at(text, eq) !== 0x3d) return false;
  let r = skipSpace(text, eq + 1);
  if ((text.startsWith("extern", r) || text.startsWith("packed", r)) && isSpace(at(text, r + 6)))
    r = skipSpace(text, r + 6);
  let len = 0;
  if (text.startsWith("enum", r)) len = 4;
  else if (text.startsWith("struct", r)) len = 6;
  else if (text.startsWith("union", r)) len = 5;
  else return false;
  const c = at(text, skipSpace(text, r + len));
  return c === 0x28 || c === 0x7b;
}

/** IDENTIFIER, `\b(?!KEYWORD)(?!\d)\w+\b`, at `i`: its end, or -1. */
function idEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0 || !isWord(c) || isDigit(c) || isWord(at(text, i - 1))) return -1;
  const e = wordEnd(text, i + 1);
  if (e - i <= KEYWORD_MAX && KEYWORD_SET.has(text.slice(i, e))) return -1;
  return e;
}

/**
 * `ALIGN`, `align\s*\((?:[^()]|\([^()]*\))*\)`, at `i`: its end, or -1. Giving back a unit puts
 * a `(` or a non-parenthesis next, never the `)` the loop needs, so only the longest run counts.
 */
function alignEnd(text: string, i: number): number {
  if (!text.startsWith("align", i)) return -1;
  let k = skipSpace(text, i + 5);
  if (at(text, k) !== 0x28) return -1;
  k++;
  for (;;) {
    const open = nextOccurrence(text, "(", k);
    const close = nextOccurrence(text, ")", k);
    if (close < 0) return -1;
    if (open < 0 || close < open) return close + 1;
    // a `(` first: `\([^()]*\)`, closed before any other `(`
    const inner = nextOccurrence(text, "(", open + 1);
    const innerClose = nextOccurrence(text, ")", open + 1);
    if (innerClose < 0 || (inner >= 0 && inner < innerClose)) return -1;
    k = innerClose + 1;
  }
}

/**
 * PREFIX_TYPE_OP at `p`: `\?|\bpromise->|(?:\[[^[\]]*\]|\*(?!\*)|\*\*)(?:\s*ALIGN|\s*const\b|
 * \s*volatile\b|\s*allowzero\b)*`, with as many qualifiers as there are: its end, or -1. (Fewer
 * qualifiers leave a qualifier, a keyword, next, where nothing of TYPE can go on.)
 */
function prefixEnd(text: string, p: number): number {
  const c = at(text, p);
  if (c === 0x3f) return p + 1;
  let k: number;
  if (c === 0x5b) {
    const open = nextOccurrence(text, "[", p + 1);
    const close = nextOccurrence(text, "]", p + 1);
    if (close < 0 || (open >= 0 && open < close)) return -1;
    k = close + 1;
  } else if (c === 0x2a) {
    k = at(text, p + 1) === 0x2a ? p + 2 : p + 1;
  } else {
    return text.startsWith("promise->", p) && !isWord(at(text, p - 1)) ? p + 9 : -1;
  }
  for (;;) {
    const t = skipSpace(text, k);
    const a = alignEnd(text, t);
    if (a >= 0) k = a;
    else if (text.startsWith("const", t) && !isWord(at(text, t + 5))) k = t + 5;
    else if (text.startsWith("volatile", t) && !isWord(at(text, t + 8))) k = t + 8;
    else if (text.startsWith("allowzero", t) && !isWord(at(text, t + 9))) k = t + 9;
    else return k;
  }
}

/**
 * The memos of TYPE's scans in one call of a matcher, kept on the whole text: a match cuts the
 * fragment, and the next call gets the rest as a new string, which would otherwise scan the same
 * units again (`[:a,]` repeated, then a `{`: each type in the brackets is a match, and each time
 * the units up to the `{` are walked again). Positions are the whole text's (`base` is the
 * fragment's offset in it). What a scan finds depends on where the fragment ends (a lookahead
 * stops there), so the memos are per end. Resolved on first use: most scans are short and never
 * need them. Undefined maps for a short text.
 */
class TypeMemos {
  base = 0;
  private root: string | undefined;
  private end = 0;
  private maps = new Map<string, Map<number, number> | undefined>();
  constructor(private readonly text: string) {}

  private resolve(): string {
    if (this.root === undefined) {
      [this.root, this.base] = located(this.text);
      this.end = this.base + this.text.length;
    }
    return this.root;
  }

  /** The memo `name` (with `base` set), or undefined for a short text. */
  get(name: string): Map<number, number> | undefined {
    if (!this.maps.has(name)) {
      const root = this.resolve();
      this.maps.set(name, memo(root, `zig-${name}@${this.end}`)());
    }
    return this.maps.get(name);
  }
}

/** Steps a TYPE scan takes before it uses its memo (see `memoized` in textindex.ts). */
const MEMO_AFTER = 16;

/** `(?:\.ID)*` after an ID ending at `k`: where the chain ends. */
function chainEnd(text: string, k: number, memos: TypeMemos): number {
  for (let steps = 0; ; steps++) {
    if (at(text, k) !== 0x2e) return k;
    const next = idEnd(text, k + 1);
    if (next < 0) return k;
    k = next;
    if (steps === MEMO_AFTER) break;
  }
  // a long chain: memoized (where it ends doesn't depend on where it started)
  const m = memos.get("chain");
  if (!m) return chainEnd(text, k, NO_MEMOS);
  const base = memos.base;
  const path: number[] = [];
  let end: number;
  for (;;) {
    const known = m.get(k + base);
    if (known !== undefined) {
      end = known - base;
      break;
    }
    path.push(k);
    const next = at(text, k) === 0x2e ? idEnd(text, k + 1) : -1;
    if (next < 0) {
      end = k;
      break;
    }
    k = next;
  }
  for (const p of path) m.set(p + base, end + base);
  return end;
}

/**
 * SUFFIX_EXPR at `q`: `\bpromise\b|(?:\berror\.)?ID(?:\.ID)*(?!\s+ID)`, the end where TYPE can go
 * on, or -1. The longest chain, if no ID follows it after spaces; else a shorter chain ends before
 * a `.`, where no lookahead after TYPE holds and no other unit starts: none.
 */
function suffixEnd(text: string, q: number, memos: TypeMemos): number {
  if (text.startsWith("promise", q) && isBoundary(text, q) && isBoundary(text, q + 7)) return q + 7;
  let i = q;
  if (text.startsWith("error.", q) && isBoundary(text, q)) i = q + 6;
  const first = idEnd(text, i);
  if (first < 0) return -1;
  const e = chainEnd(text, first, memos);
  // `(?!\s+ID)`
  const t = skipSpace(text, e);
  return t > e && idEnd(text, t) >= 0 ? -1 : e;
}

/** `(?=\s*(?:ALIGN\s*)?[…])` at `e`: the character after the spaces (and an ALIGN). */
function afterAlign(text: string, e: number): number {
  const t = skipSpace(text, e);
  const a = alignEnd(text, t);
  return at(text, a >= 0 ? skipSpace(text, a) : t);
}

interface Follows {
  /** The memo's name. */
  name: string;
  test: (text: string, e: number) => boolean;
}

/** `[=;,)]` after the spaces (and an ALIGN) */
const declarationFollows: Follows = {
  name: "type-declaration",
  test: (text, e) => {
    const c = afterAlign(text, e);
    return c === 0x3d || c === 0x3b || c === 0x2c || c === 0x29;
  },
};
/** `\{` after the spaces (and an ALIGN) */
const blockFollows: Follows = {
  name: "type-block",
  test: (text, e) => afterAlign(text, e) === 0x7b,
};
/** `;` after the spaces (and an ALIGN) */
const semicolonFollows: Follows = {
  name: "type-semicolon",
  test: (text, e) => afterAlign(text, e) === 0x3b,
};

/** No memos (a short text, or one scanned without them). */
const NO_MEMOS = { base: 0, get: () => undefined } as unknown as TypeMemos;

/**
 * `TYPE(?=…)` at `s`: `(?!\s)(?:!?\s*(?:PREFIX_TYPE_OP\s*)*SUFFIX_EXPR)+` then the lookahead, the
 * end, or -1.
 *
 * The regex backtracks from the longest run of units, and every choice but the longest at each
 * step (fewer qualifiers, a shorter `.` chain, `promise` before `->`) leaves a keyword or a `.`
 * next, where neither another unit nor the lookahead can go on. So TYPE ends at the last unit end
 * on the one greedy path where the lookahead holds. The path from a prefix position doesn't
 * depend on where TYPE started: after `MEMO_AFTER` steps, the result from each is memoized.
 */
function typeEnd(text: string, s: number, follows: Follows, memos: TypeMemos): number {
  if (s >= text.length || isSpace(text.charCodeAt(s))) return -1;
  let m: Map<number, number> | undefined;
  let steps = 0;
  const path: number[] = [];
  let best = -1;
  // positions on `path` before this index have `best` as their result
  let bestAt = 0;
  let result: number | undefined;
  let i = s;
  outer: for (;;) {
    // `!?\s*`
    let p = i;
    if (at(text, p) === 0x21) p++;
    p = skipSpace(text, p);
    // `(?:PREFIX_TYPE_OP\s*)*`
    for (;;) {
      if (++steps > MEMO_AFTER) {
        if (steps === MEMO_AFTER + 1) m = memos.get(follows.name);
        // not at the fragment's start, where `\b` sees no character before it (in a longer
        // fragment, one may be there)
        if (m && p > 0) {
          const known = m.get(p + memos.base);
          if (known !== undefined) {
            result = known < 0 ? -1 : known - memos.base;
            break outer;
          }
          path.push(p);
        }
      }
      const x = prefixEnd(text, p);
      if (x < 0) break;
      p = skipSpace(text, x);
    }
    const e = suffixEnd(text, p, memos);
    // a suffix is never empty: `e <= p` only from a corrupt memo, which must not loop
    if (e <= p) break;
    if (follows.test(text, e)) {
      best = e;
      bestAt = path.length;
    }
    i = e;
  }
  if (result !== undefined && result >= 0) {
    best = result;
    bestAt = path.length;
  }
  if (m) {
    const base = memos.base;
    for (let k = 0; k < path.length; k++)
      m.set(path[k]! + base, k < bestAt && best >= 0 ? best + base : -1);
  }
  return best;
}

/**
 * `(:\s*)TYPE(?=\s*(?:ALIGN\s*)?[=;,)])|TYPE(?=\s*(?:ALIGN\s*)?\{)`: at each start, a type after
 * a `:` (and spaces), then a type at the start itself before a `{`.
 */
const typeAnnotation: Matcher = (text, from) => {
  const n = text.length;
  const memos = new TypeMemos(text);
  // TYPE before a `{` needs one after its start
  let brace = nextOccurrence(text, "{", from);
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x3a) {
      const t = skipSpace(text, s + 1);
      const e = typeEnd(text, t, declarationFollows, memos);
      if (e >= 0) return { index: t, length: e - t };
      continue;
    }
    if (brace >= 0 && brace < s) brace = nextOccurrence(text, "{", s);
    if (brace < 0) {
      // only a `:` can start a match now
      const colon = text.indexOf(":", s + 1);
      if (colon < 0) return null;
      s = colon - 1;
      continue;
    }
    if (isWord(c)) {
      const runEnd = wordEnd(text, s + 1);
      if (!isWord(at(text, s - 1)) && !isDigit(c)) {
        const e = typeEnd(text, s, blockFollows, memos);
        if (e >= 0) return { index: s, length: e - s };
      }
      // no other start inside the word
      s = runEnd - 1;
      continue;
    }
    if (c === 0x21 || c === 0x3f || c === 0x5b || c === 0x2a) {
      const e = typeEnd(text, s, blockFollows, memos);
      if (e >= 0) return { index: s, length: e - s };
    }
  }
  return null;
};

/** `(\)\s*)TYPE(?=\s*(?:ALIGN\s*)?;)` */
const returnType: Matcher = (text, from) => {
  const memos = new TypeMemos(text);
  for (let s = text.indexOf(")", from); s >= 0; s = text.indexOf(")", s + 1)) {
    const t = skipSpace(text, s + 1);
    const e = typeEnd(text, t, semicolonFollows, memos);
    if (e >= 0) return { index: t, length: e - t };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `\b` at `i` before a word character after a non-word one, or the like: `isBoundary`. */
const b = isBoundary;

/**
 * After a hex or decimal run ending at `j`: `(?:\.D*)?(?:[xX][+-]?D+)?\b`, where D is the digit
 * class and x the exponent letter. Giving back fraction digits leaves a digit next, which only the
 * `\b` after an empty fraction (`.` then a digit) accepts.
 */
function numberRest(
  text: string,
  j: number,
  digit: (c: number) => boolean,
  exp: (c: number) => boolean,
): number {
  const exponent = (k: number): number => {
    if (!exp(at(text, k))) return -1;
    let d = k + 1;
    const sign = at(text, d);
    if (sign === 0x2b || sign === 0x2d) d++;
    let e = d;
    while (digit(at(text, e))) e++;
    return e > d && b(text, e) ? e : -1;
  };
  if (at(text, j) === 0x2e) {
    let f = j + 1;
    while (digit(at(text, f))) f++;
    const x = exponent(f);
    if (x >= 0) return x;
    if (b(text, f)) return f;
    if (f > j + 1) return j + 1; // `.` then a digit: a boundary
  }
  const x = exponent(j);
  if (x >= 0) return x;
  return b(text, j) ? j : -1;
}

/** The number at a word start `s` (a digit): its end, or -1. */
function numberEnd(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30) {
    const kind = at(text, s + 1);
    if (kind === 0x62 || kind === 0x6f) {
      // `0b[01]+` / `0o[0-7]+`, then `\b`
      const top = kind === 0x62 ? 0x31 : 0x37;
      let k = s + 2;
      while (k < text.length && text.charCodeAt(k) >= 0x30 && text.charCodeAt(k) <= top) k++;
      if (k > s + 2 && b(text, k)) return k;
    } else if (kind === 0x78) {
      let k = s + 2;
      while (isHex(at(text, k))) k++;
      if (k > s + 2) {
        const e = numberRest(text, k, isHex, (c) => c === 0x70 || c === 0x50);
        if (e >= 0) return e;
      }
    }
  }
  let k = s + 1;
  while (isDigit(at(text, k))) k++;
  return numberRest(text, k, isDigit, (c) => c === 0x65 || c === 0x45);
}

const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const e = numberEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    s = wordEnd(text, s + 1) - 1;
  }
  return null;
};

// ------------------------------------------------------------------------------------ operators

/**
 * `\.[*?]|\.{2,3}|[-=]>|\*\*|\+\+|\|\||(?:<<|>>|[-+*]%|[-+*\/%^&|<>!=])=?|[?~]` at `s`: the
 * length, or 0.
 */
function operatorAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  switch (c) {
    case 0x2e: // .
      if (d === 0x2a || d === 0x3f) return 2;
      if (d === 0x2e) return at(text, s + 2) === 0x2e ? 3 : 2;
      return 0;
    case 0x3f: // ?
    case 0x7e: // ~
      return 1;
  }
  if ((c === 0x2d || c === 0x3d) && d === 0x3e) return 2;
  if ((c === 0x2a || c === 0x2b || c === 0x7c) && d === c) return 2;
  let len: number;
  if ((c === 0x3c || c === 0x3e) && d === c) len = 2;
  else if ((c === 0x2d || c === 0x2b || c === 0x2a) && d === 0x25) len = 2;
  else if (
    c === 0x2d ||
    c === 0x2b ||
    c === 0x2a ||
    c === 0x2f ||
    c === 0x25 ||
    c === 0x5e ||
    c === 0x26 ||
    c === 0x7c ||
    c === 0x3c ||
    c === 0x3e ||
    c === 0x21 ||
    c === 0x3d
  )
    len = 1;
  else return 0;
  return at(text, s + len) === 0x3d ? len + 1 : len;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const len = operatorAt(text, s);
    if (len > 0) return { index: s, length: len };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const typeAnnotationPattern: Pattern = { match: typeAnnotation };
const returnTypePattern: Pattern = { match: returnType };

export const zig: Grammar = {
  comment: [{ match: docComment, alias: "doc-comment" }, { match: lineComment }],
  string: [
    { match: string, greedy: true },
    { match: multilineString, greedy: true },
  ],
  char: { match: char, greedy: true },
  builtin: { match: builtin },
  label: { match: label },
  "class-name": [{ match: wordThen(containerFollows) }, typeAnnotationPattern, returnTypePattern],
  "builtin-type": { match: words(BUILTIN_TYPES), alias: "keyword" },
  keyword: { match: words(KEYWORDS) },
  function: { match: wordThen((text, e) => at(text, skipSpace(text, e)) === 0x28) },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  operator: { match: operator },
  punctuation: { match: oneOf(".:,;(){}[]") },
};

// the type patterns tokenize their text with Zig (prism-zig.js sets `inside` to the grammar)
typeAnnotationPattern.inside = zig;
returnTypePattern.inside = zig;

export const definition: LanguageDefinition = { prism: "zig", grammar: zig };
