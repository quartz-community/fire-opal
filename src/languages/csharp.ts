// C# as Obsidian has it: prism-csharp.js (clike extended), then prism-xml-doc.js, which inserts
// `doc-comment` (`///` lines with markup's tags inside) before `comment`. Token types in
// Obsidian's order (`scripts/dump-grammar.ts csharp 3`).
//
// C#'s grammar builds its type patterns from templates: a name (`@?\b[A-Za-z_]\w*\b`), nested
// generics (`<…>`, four levels) and parentheses (four levels), identifiers (`a.b<c>.d`), arrays
// (`[,,]`), tuples and type expressions. Each template is a function here. The ones that can
// end in more than one place (an identifier gives back its generics and its last segments, a
// type expression its arrays and `?`) report their ends in the order the regex's backtracking
// tries them (`Ends`), and the pattern takes the first end its lookahead accepts.
import {
  at,
  isBoundary,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { afterStartOrAt, literal, oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { markup } from "./markup";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const LPAREN = 0x28;
const RPAREN = 0x29;
const LT = 0x3c;
const GT = 0x3e;
const LBRACKET = 0x5b;
const RBRACKET = 0x5d;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const DOT = 0x2e;
const COMMA = 0x2c;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const QUESTION = 0x3f;
const SLASH = 0x2f;
const STAR = 0x2a;
const EQUALS = 0x3d;
const AT = 0x40;
const DOLLAR = 0x24;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `i` is the start of a word (a `\b` before a `\w`). */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

/** `[A-Za-z_]` */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** A set of ASCII characters as a table. */
function charSet(chars: string): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}

function inSet(set: Uint8Array, c: number): boolean {
  return c >= 0 && c < 128 && set[c] === 1;
}

// ------------------------------------------------------------------------------------- keywords

/** prism-csharp.js's `keywordKinds`, word for word (the keyword regexes are built from them). */
export const KEYWORD_KINDS = {
  type: "bool byte char decimal double dynamic float int long object sbyte short string uint ulong ushort var void",
  typeDeclaration: "class enum interface record struct",
  contextual:
    "add alias and ascending async await by descending from(?=\\s*(?:\\w|$)) get global group into init(?=\\s*;) join let nameof not notnull on or orderby partial remove select set unmanaged value when where with(?=\\s*{)",
  other:
    "abstract as base break case catch checked const continue default delegate do else event explicit extern finally fixed for foreach goto if implicit in internal is lock namespace new null operator out override params private protected public readonly ref return sealed sizeof stackalloc static switch this throw try typeof unchecked unsafe using virtual volatile while yield",
};

const TYPE = 1;
const DECLARATION = 2;
const CONTEXTUAL = 4;
const OTHER = 8;
const ALL = TYPE | DECLARATION | CONTEXTUAL | OTHER;
/** `nonTypeKeywords`: what an identifier can't start with. */
const NON_TYPE = DECLARATION | CONTEXTUAL | OTHER;
/** `nonContextualKeywords` */
const NON_CONTEXTUAL = TYPE | DECLARATION | OTHER;

/** The lookahead after `from`, `init` and `with`. */
const enum After {
  None,
  /** `(?=\s*(?:\w|$))` */
  WordOrEnd,
  /** `(?=\s*;)` */
  Semicolon,
  /** `(?=\s*{)` */
  Brace,
}

interface Keyword {
  word: string;
  kind: number;
  after: After;
}

/** The keywords by first character (all are lowercase ASCII words). */
const KEYWORDS_BY_FIRST: Array<Keyword[] | undefined> = [];
for (const [kind, list] of [
  [TYPE, KEYWORD_KINDS.type],
  [DECLARATION, KEYWORD_KINDS.typeDeclaration],
  [CONTEXTUAL, KEYWORD_KINDS.contextual],
  [OTHER, KEYWORD_KINDS.other],
] as const) {
  for (const entry of list.split(" ")) {
    const paren = entry.indexOf("(");
    const word = paren < 0 ? entry : entry.slice(0, paren);
    const after = entry.includes("\\w")
      ? After.WordOrEnd
      : entry.includes(";")
        ? After.Semicolon
        : entry.includes("{")
          ? After.Brace
          : After.None;
    (KEYWORDS_BY_FIRST[word.charCodeAt(0)] ??= []).push({ word, kind, after });
  }
}

/**
 * `\b(?:…)\b` over the keywords of the kinds in `mask` at `p`: the keyword's length, or 0. Every
 * keyword is a whole word (`\b` after it), so the word at `p` is the only candidate.
 */
function keywordLength(text: string, p: number, mask: number): number {
  const c = at(text, p);
  const candidates = c >= 0x61 && c <= 0x7a ? KEYWORDS_BY_FIRST[c] : undefined;
  if (!candidates || !wordStart(text, p)) return 0;
  const e = wordEnd(text, p + 1);
  const length = e - p;
  for (const k of candidates) {
    if (k.word.length !== length || !(k.kind & mask) || !text.startsWith(k.word, p)) continue;
    switch (k.after) {
      case After.None:
        return length;
      case After.WordOrEnd: {
        const s = skipSpace(text, e);
        return s === text.length || isWord(text.charCodeAt(s)) ? length : 0;
      }
      case After.Semicolon:
        return is(text, skipSpace(text, e), ";") ? length : 0;
      case After.Brace:
        return is(text, skipSpace(text, e), "{") ? length : 0;
    }
  }
  return 0;
}

/** The first word start at `from` or later whose keyword (of `mask`) gives a match. */
function keywordMatcher(mask: number): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      if (wordStart(text, i)) {
        const length = keywordLength(text, i, mask);
        if (length) return { index: i, length };
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

const keyword = keywordMatcher(ALL);

/**
 * The start of each word at `from` or later that is one of `list` (a whole word), in order:
 * `visit(start, word)` returns a match to stop with.
 */
function eachWord(
  text: string,
  from: number,
  list: readonly string[],
  visit: (s: number, word: string) => Match | null,
): Match | null {
  // the next occurrence of each word, the nearest first (the words are rare: jumping beats a
  // pass over every word of the text). By lookup in a long text: a word that occurs far away
  // (or not at all) would otherwise be searched for to the end of the text after each match
  const next = list.map((w) => nextOccurrence(text, w, from));
  for (;;) {
    let i = -1;
    let best = -1;
    for (let j = 0; j < next.length; j++) {
      const k = next[j]!;
      if (k >= 0 && (best < 0 || k < best)) {
        best = k;
        i = j;
      }
    }
    if (i < 0) return null;
    const w = list[i]!;
    next[i] = nextOccurrence(text, w, best + 1);
    if (wordStart(text, best) && !isWord(at(text, best + w.length))) {
      const m = visit(best, w);
      if (m) return m;
    }
  }
}

/** Like {@link eachWord}, for words that may be followed by more word characters (`\bword`). */
function eachPrefix(
  text: string,
  from: number,
  word: string,
  visit: (s: number) => Match | null,
): Match | null {
  for (let i = text.indexOf(word, from); i >= 0; i = text.indexOf(word, i + 1)) {
    if (!wordStart(text, i)) continue;
    const m = visit(i);
    if (m) return m;
  }
  return null;
}

// ------------------------------------------------------------------------------------ templates

/** `@?\b[A-Za-z_]\w*\b` at `p`: its end, or -1 (one way to match). */
function nameEnd(text: string, p: number): number {
  const c = at(text, p);
  if (c === AT) return isNameStart(at(text, p + 1)) ? wordEnd(text, p + 2) : -1;
  if (!isNameStart(c) || !wordStart(text, p)) return -1;
  return wordEnd(text, p + 1);
}

/** `[;=+\-*\/%&|^]`: what generics can't hold (besides `<` and `>`). */
const GENERIC_STOP = charSet(";=+-*/%&|^");

/**
 * `<(?:[^<>;=+\-*\/%&|^]|<…>)*>`, nested four levels deep (the fourth holds no `<`), at `p` (a
 * `<`): its end, or -1. The class takes neither bracket, so there is one way to match.
 */
function genericEnd(text: string, p: number, depth = 4): number {
  const n = text.length;
  let k = p + 1;
  for (;;) {
    if (k >= n) return -1;
    const c = text.charCodeAt(k);
    if (c === GT) return k + 1;
    if (c === LT) {
      if (depth === 1) return -1;
      k = genericEnd(text, k, depth - 1);
      if (k < 0) return -1;
      continue;
    }
    if (c < 128 && GENERIC_STOP[c]) return -1;
    k++;
  }
}

/** `\((?:[^()]|\(…\))*\)`, nested four levels deep, at `p` (a `(`): its end, or -1. */
function roundEnd(text: string, p: number, depth = 4): number {
  const n = text.length;
  let k = p + 1;
  for (;;) {
    if (k >= n) return -1;
    const c = text.charCodeAt(k);
    if (c === RPAREN) return k + 1;
    if (c === LPAREN) {
      if (depth === 1) return -1;
      k = roundEnd(text, k, depth - 1);
      if (k < 0) return -1;
      continue;
    }
    k++;
  }
}

/** `\[\s*(?:,\s*)*\]` at `p`: its end, or -1. */
function arrayEnd(text: string, p: number): number {
  if (at(text, p) !== LBRACKET) return -1;
  let k = skipSpace(text, p + 1);
  while (at(text, k) === COMMA) k = skipSpace(text, k + 1);
  return at(text, k) === RBRACKET ? k + 1 : -1;
}

/** `[,()<>[\];=+\-*\/%&|^]`: what a tuple element's single character can't be. */
const TUPLE_STOP = charSet(",()<>[];=+-*/%&|^");

/** `[^,()<>[\];=+\-*\/%&|^]|<generic>|(round)|[array]` at `k`: its end, or -1. */
function tupleElementEnd(text: string, k: number): number {
  if (k >= text.length) return -1;
  const c = text.charCodeAt(k);
  if (c === LT) return genericEnd(text, k);
  if (c === LPAREN) return roundEnd(text, k);
  if (c === LBRACKET) return arrayEnd(text, k);
  return c < 128 && TUPLE_STOP[c] ? -1 : k + 1;
}

/**
 * `\(E+(?:,E+)+\)` (E a tuple element) at `p`: its end, or -1. An element never starts with `,`
 * or `)`, so giving one back can't help: one way to match.
 */
function tupleEnd(text: string, p: number): number {
  let k = p + 1;
  let groups = 0;
  for (;;) {
    const start = k;
    for (;;) {
      const e = tupleElementEnd(text, k);
      if (e < 0) break;
      k = e;
    }
    if (k === start) return -1;
    groups++;
    const c = at(text, k);
    if (c === COMMA) k++;
    else return c === RPAREN && groups >= 2 ? k + 1 : -1;
  }
}

/**
 * Where a template can end, in the order its regex's backtracking tries the ends: `accept(end)`
 * is the rest of the pattern (true stops). Returns whether an end was accepted.
 */
type Ends = (text: string, p: number, accept: (end: number) => boolean) => boolean;

/**
 * `(?:\s*(?:\?\s*)?ARRAY)*(?:\s*\?)?` after `e` (the end of a type's name): the arrays taken
 * greedily, then given back one by one; after each count of arrays, a `?` that follows first.
 */
function arrayTail(text: string, e: number, accept: (end: number) => boolean): boolean {
  // the common case: nothing follows
  let s = skipSpace(text, e);
  let c = at(text, s);
  if (c !== QUESTION && c !== LBRACKET) return accept(e);
  const ends = [e];
  const questions: number[] = [];
  for (;;) {
    let a = -1;
    if (c === QUESTION) {
      const t = skipSpace(text, s + 1);
      if (at(text, t) === LBRACKET) a = arrayEnd(text, t);
    } else if (c === LBRACKET) a = arrayEnd(text, s);
    questions.push(c === QUESTION ? s + 1 : -1);
    if (a < 0) break;
    ends.push(a);
    s = skipSpace(text, a);
    c = at(text, s);
  }
  for (let j = ends.length - 1; j >= 0; j--) {
    if (j < questions.length && questions[j]! >= 0 && accept(questions[j]!)) return true;
    if (accept(ends[j]!)) return true;
  }
  return false;
}

/**
 * `(?!NON_TYPE_KEYWORD)N(?:\s*G)?(?:\s*\.\s*N(?:\s*G)?)*` (N a name, G generics) at `p`, with
 * `tail` (arrays and `?`, or nothing) after it. The segments are taken greedily; the regex then
 * gives back, from the last segment to the first, its generics (when it has them: what follows
 * is `<`, so no more segments) and then the segment itself. Only the last end can have a tail:
 * the others are followed by `.` or `<`.
 */
function identifierEnds(
  text: string,
  p: number,
  accept: (end: number) => boolean,
  withTail: boolean,
): boolean {
  if (keywordLength(text, p, NON_TYPE)) return false;
  let n = nameEnd(text, p);
  if (n < 0) return false;
  // one segment without generics (most names): no arrays to keep
  let s = skipSpace(text, n);
  let c = at(text, s);
  if (c !== LT && c !== DOT) return withTail ? arrayTail(text, n, accept) : accept(n);
  const fulls: number[] = [];
  const names: number[] = [];
  for (;;) {
    let full = n;
    let bare = -1;
    if (c === LT) {
      const g = genericEnd(text, s);
      if (g >= 0) {
        full = g;
        bare = n;
      }
    }
    fulls.push(full);
    names.push(bare);
    const d = skipSpace(text, full);
    if (at(text, d) !== DOT) break;
    n = nameEnd(text, skipSpace(text, d + 1));
    if (n < 0) break;
    s = skipSpace(text, n);
    c = at(text, s);
  }
  for (let i = fulls.length - 1; i >= 0; i--) {
    if (withTail ? arrayTail(text, fulls[i]!, accept) : accept(fulls[i]!)) return true;
    if (names[i]! >= 0 && accept(names[i]!)) return true;
  }
  return false;
}

/** `identifier`'s ends. */
const identifier: Ends = (text, p, accept) => identifierEnds(text, p, accept, false);

/** `typeExpressionWithoutTuple`: `IDENTIFIER(?:\s*(?:\?\s*)?ARRAY)*(?:\s*\?)?` */
const typeExpressionWithoutTuple: Ends = (text, p, accept) => identifierEnds(text, p, accept, true);

/** `typeExpression`: `(?:TUPLE|IDENTIFIER)(?:\s*(?:\?\s*)?ARRAY)*(?:\s*\?)?` */
const typeExpression: Ends = (text, p, accept) => {
  if (at(text, p) === LPAREN) {
    const t = tupleEnd(text, p);
    // an identifier can't start with `(`
    return t >= 0 && arrayTail(text, t, accept);
  }
  return identifierEnds(text, p, accept, true);
};

/** The first end of {@link arrayTail} after `e` that `accept` accepts, or -1. */
function tailFirst(text: string, e: number, accept: (end: number) => boolean): number {
  const c = at(text, skipSpace(text, e));
  if (c !== QUESTION && c !== LBRACKET) return accept(e) ? e : -1;
  let r = -1;
  arrayTail(text, e, (f) => {
    if (!accept(f)) return false;
    r = f;
    return true;
  });
  return r;
}

/**
 * The first end of an identifier at `p` (with `tail` after the last segment, if `withTail`)
 * that `accept` accepts, or -1: {@link identifierEnds} with one result per segment, memoized
 * (`memoName`, one per `accept`). The ends from a segment on are the ends of the segments after
 * it, then its own: they don't depend on where the identifier started (only the keyword check
 * does), so an identifier that starts inside a chain whose later segments were tried before
 * stops at the first segment known. Without it, a long chain (`a.a.a…`) is parsed from each of
 * its segments.
 */
function identifierFirst(
  text: string,
  p: number,
  accept: (end: number) => boolean,
  withTail: boolean,
  memoName: string,
): number {
  if (keywordLength(text, p, NON_TYPE)) return -1;
  let n = nameEnd(text, p);
  if (n < 0) return -1;
  // one segment without generics (most names): nothing to remember
  const s0 = at(text, skipSpace(text, n));
  if (s0 !== LT && s0 !== DOT) {
    return withTail ? tailFirst(text, n, accept) : accept(n) ? n : -1;
  }
  const known = memo(text, memoName)();
  const starts: number[] = [];
  const fulls: number[] = [];
  const names: number[] = [];
  let q = p;
  // the result of the segments after the last one parsed, if known
  let after = -1;
  let last = false;
  for (;;) {
    const k = known?.get(q);
    if (k !== undefined) {
      after = k;
      break;
    }
    let full = n;
    let bare = -1;
    const s = skipSpace(text, n);
    if (at(text, s) === LT) {
      const g = genericEnd(text, s);
      if (g >= 0) {
        full = g;
        bare = n;
      }
    }
    starts.push(q);
    fulls.push(full);
    names.push(bare);
    const d = skipSpace(text, full);
    if (at(text, d) === DOT) {
      q = skipSpace(text, d + 1);
      n = nameEnd(text, q);
      if (n >= 0) continue;
    }
    last = true;
    break;
  }
  let r = after;
  for (let i = fulls.length - 1; i >= 0; i--) {
    if (r < 0) {
      const full = fulls[i]!;
      if (withTail && last && i === fulls.length - 1) r = tailFirst(text, full, accept);
      else if (accept(full)) r = full;
    }
    if (r < 0 && names[i]! >= 0 && accept(names[i]!)) r = names[i]!;
    known?.set(starts[i]!, r);
  }
  return r;
}

/** `typeExpression`'s first end that `accept` accepts, or -1 (see {@link identifierFirst}). */
function typeExpressionFirst(
  text: string,
  p: number,
  accept: (end: number) => boolean,
  memoName: string,
): number {
  if (at(text, p) === LPAREN) {
    const t = tupleEnd(text, p);
    return t >= 0 ? tailFirst(text, t, accept) : -1;
  }
  return identifierFirst(text, p, accept, true, memoName);
}

/** `N(?:\s*G)?`: with the generics, then without. */
const genericName: Ends = (text, p, accept) => {
  const n = nameEnd(text, p);
  if (n < 0) return false;
  const s = skipSpace(text, n);
  if (at(text, s) === LT) {
    const g = genericEnd(text, s);
    if (g >= 0 && accept(g)) return true;
  }
  return accept(n);
};

/** The first end of `ends` at `p` (the regex's greedy choice), or -1. */
function firstEnd(ends: Ends, text: string, p: number): number {
  let end = -1;
  ends(text, p, (e) => {
    end = e;
    return true;
  });
  return end;
}

/** The ends of `ends` at `p`, in order. */
function allEnds(ends: Ends, text: string, p: number): number[] {
  const out: number[] = [];
  ends(text, p, (e) => {
    out.push(e);
    return false;
  });
  return out;
}

/**
 * Each place a type can start at `from` or later, in order: a name (`@x`, or a word start with
 * a letter or `_`) and, with `tuples`, a `(`. `visit(p)` returns a match to stop with.
 */
function eachTypeStart(
  text: string,
  from: number,
  tuples: boolean,
  visit: (p: number) => Match | null,
): Match | null {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === AT || (c === LPAREN && tuples)) {
      const m = visit(i);
      if (m) return m;
      continue;
    }
    if (!isWord(c)) continue;
    if (isNameStart(c) && wordStart(text, i)) {
      const m = visit(i);
      if (m) return m;
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
}

/** A pattern that is just a template, at its leftmost start, greedily (inside grammars). */
function leftmost(ends: Ends, tuples: boolean): Matcher {
  return (text, from) =>
    eachTypeStart(text, from, tuples, (p) => {
      const e = firstEnd(ends, text, p);
      return e >= 0 ? { index: p, length: e - p } : null;
    });
}

/**
 * `(?:SEP ELEMENT)*(?=…)`, greedy, as the regex backtracks through it: from each position, the
 * next element's ends in order (each tried to the end of the list), then stopping there if the
 * lookahead holds. A position's outcome doesn't depend on how it was reached, so each is tried
 * once. Iterative: a list can be as long as the text. `first` are the ends of the list's first
 * element (the list has at least one).
 */
function listEnd(
  first: number[],
  next: (pos: number) => number[],
  accept: (pos: number) => boolean,
): number {
  const failed = new Set<number>();
  const stack: Array<{ pos: number; ends: number[]; i: number }> = [{ pos: -1, ends: first, i: 0 }];
  while (stack.length) {
    const top = stack[stack.length - 1]!;
    if (top.i < top.ends.length) {
      const e = top.ends[top.i++]!;
      if (!failed.has(e)) stack.push({ pos: e, ends: next(e), i: 0 });
      continue;
    }
    if (top.pos >= 0) {
      if (accept(top.pos)) return top.pos;
      failed.add(top.pos);
    }
    stack.pop();
  }
  return -1;
}

// -------------------------------------------------------------------------- round expressions

/** `\/\*(?:[^*]|\*(?!\/))*\*\/` at `k` (a `/` before a `*`): its end, or -1. */
function blockCommentEnd(text: string, k: number): number {
  const close = nextOccurrence(text, "*/", k + 2);
  return close < 0 ? -1 : close + 2;
}

/** `"(?:\\.|[^\\"\r\n])*"` at `k`: its end, or -1. */
function regularStringEnd(text: string, k: number): number {
  if (at(text, k) !== QUOTE) return -1;
  return memoized(memo(text, "csharp-string"), k + 1, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === BACKSLASH) {
      return j + 1 < text.length && !isLineTerminator(text.charCodeAt(j + 1))
        ? j + 2
        : { done: -1 };
    }
    if (c === QUOTE) return { done: j + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : j + 1;
  });
}

/** `[\da-fA-F]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

/**
 * `'(?:[^\r\n'\\]|\\.|\\[Uux][\da-fA-F]{1,8})'` at `k`: its end, or -1. One unit between the
 * quotes: `\\.` only when a quote follows it; `\\[Uux]` with all its hex digits (up to 8).
 */
function charEnd(text: string, k: number): number {
  if (at(text, k) !== APOSTROPHE) return -1;
  const c = at(text, k + 1);
  if (c < 0 || c === 0x0a || c === 0x0d || c === APOSTROPHE) return -1;
  if (c !== BACKSLASH) return is(text, k + 2, "'") ? k + 3 : -1;
  const d = at(text, k + 2);
  if (d < 0) return -1;
  if (!isLineTerminator(d) && is(text, k + 3, "'")) return k + 4;
  if (d !== 0x55 && d !== 0x75 && d !== 0x78) return -1;
  let j = k + 3;
  while (j < k + 11 && isHex(at(text, j))) j++;
  return j > k + 3 && is(text, j, "'") ? j + 1 : -1;
}

/** Round expressions: the attribute's and the verbatim string's (`m`), or the regular string's (`s`). */
const enum Round {
  /** `\/(?![*\/])|\/\/[^\r\n]*[\r\n]|\/\*…\*\/|STRING|CHAR` */
  M,
  /** `\/(?!\*)|\/\*…\*\/|STRING|CHAR` */
  S,
}

const ROUND_SPECIAL = charSet("\"'/()");

/**
 * One element of `roundExpression` at `k` (`[^"'\/()]|COMMENTS_STRINGS|\(SELF*\)`, nested so
 * that elements inside four parentheses hold only `()`), with `level` parentheses around it:
 * its end, or -1. Each starts with a character that picks its alternative: one way to match.
 */
function roundElementEnd(text: string, k: number, kind: Round, level: number): number {
  const c = at(text, k);
  if (c < 0) return -1;
  if (c >= 128 || !ROUND_SPECIAL[c]) return k + 1;
  switch (c) {
    case QUOTE:
      return regularStringEnd(text, k);
    case APOSTROPHE:
      return charEnd(text, k);
    case SLASH: {
      const d = at(text, k + 1);
      if (kind === Round.S) return d === STAR ? blockCommentEnd(text, k) : k + 1;
      if (d !== STAR && d !== SLASH) return k + 1;
      if (d === STAR) return blockCommentEnd(text, k);
      // `\/\/[^\r\n]*[\r\n]`: to the first \r or \n, which it needs
      const lf = nextOccurrence(text, "\n", k + 2);
      const cr = nextOccurrence(text, "\r", k + 2);
      const e = lf < 0 ? cr : cr < 0 ? lf : Math.min(lf, cr);
      return e < 0 ? -1 : e + 1;
    }
    case LPAREN:
      if (level === 3) return is(text, k + 1, ")") ? k + 2 : -1;
      return roundBodyEnd(text, k + 1, kind, level + 1);
    default: // `)`
      return -1;
  }
}

/** Memo names of the round bodies, by kind and level. */
const ROUND_MEMOS = [
  ["csharp-round-m0", "csharp-round-m1", "csharp-round-m2", "csharp-round-m3"],
  ["csharp-round-s0", "csharp-round-s1", "csharp-round-s2", "csharp-round-s3"],
];

/**
 * Elements at `k` up to a `)`: the end after it, or -1. Where a body ends from an element
 * doesn't depend on where the body started (memoized by kind and level: an unclosed `(` would
 * otherwise be scanned again from each `(` or `{` before it).
 */
function roundBodyEnd(text: string, k: number, kind: Round, level: number): number {
  return memoized(memo(text, ROUND_MEMOS[kind]![level]!), k, (j) => {
    if (at(text, j) === RPAREN) return { done: j + 1 };
    const e = roundElementEnd(text, j, kind, level);
    return e < 0 ? { done: -1 } : e;
  });
}

/** `\(ROUND_EXPRESSION*\)` at `k`: its end, or -1. */
function argumentsEnd(text: string, k: number): number {
  return at(text, k) === LPAREN ? roundBodyEnd(text, k + 1, Round.M, 0) : -1;
}

/** `attribute-arguments`: `\(ROUND_EXPRESSION*\)` */
const attributeArguments: Matcher = (text, from) => {
  for (let k = text.indexOf("(", from); k >= 0; k = text.indexOf("(", k + 1)) {
    const e = argumentsEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
  }
  return null;
};

// -------------------------------------------------------------------------------- interpolation

/**
 * `\{(?!\{)(?:(?![}:])ROUND)*(?::[^}\r\n]+)?\}` at `k` (a `{`): its end, or -1. Elements never
 * start with `}` or `:`, so the loop stops at the first of them (or where an element fails).
 */
function interpolationEnd(text: string, k: number, kind: Round): number {
  if (is(text, k + 1, "{")) return -1;
  const j = interpolationBodyEnd(text, k + 1, kind);
  const c = at(text, j);
  if (c === RBRACE) return j + 1;
  if (c !== COLON) return -1;
  const f = formatEnd(text, j);
  return f >= 0 && is(text, f, "}") ? f + 1 : -1;
}

/** `(?:(?![}:])ROUND)*` at `k`: its end (memoized, as the round bodies are). */
function interpolationBodyEnd(text: string, k: number, kind: Round): number {
  return memoized(memo(text, kind === Round.M ? "csharp-interp-m" : "csharp-interp-s"), k, (j) => {
    const c = at(text, j);
    if (c < 0 || c === RBRACE || c === COLON) return { done: j };
    const e = roundElementEnd(text, j, kind, 0);
    return e < 0 ? { done: j } : e;
  });
}

/**
 * `:[^}\r\n]+` at `j` (a `:`): its end, or -1. The first `}`, \r or \n, by lookup in a long
 * text (an unclosed format string would otherwise be scanned again from each interpolation
 * before it).
 */
function formatEnd(text: string, j: number): number {
  let f = text.length;
  for (const stop of FORMAT_STOPS) {
    const k = nextOccurrence(text, stop, j + 1);
    if (k >= 0 && k < f) f = k;
  }
  return f > j + 1 ? f : -1;
}

const FORMAT_STOPS = ["}", "\n", "\r"];

/**
 * `(^|[^\\])(?:\$@|@\$)"(?:""|\\[\s\S]|\{\{|INTERPOLATION|[^\\{"])*"` (greedy). Each body
 * position has one way on, except a `""`, which the regex gives back when the body can't be
 * closed later: the string then ends at the last `""`'s first quote.
 */
const verbatimInterpolationString: Matcher = (text, from) => {
  const min = from === 0 ? 0 : from + 1;
  for (let q = text.indexOf('"', min + 2); q >= 0; q = text.indexOf('"', q + 1)) {
    const a = text.charCodeAt(q - 2);
    const b = text.charCodeAt(q - 1);
    if (!((a === DOLLAR && b === AT) || (a === AT && b === DOLLAR))) continue;
    const i = q - 2;
    if (i > 0 && text.charCodeAt(i - 1) === BACKSLASH) continue;
    const end = verbatimInterpolationBodyEnd(text, q + 1);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

function verbatimInterpolationBodyEnd(text: string, k: number): number {
  const n = text.length;
  let lastPair = -1;
  for (;;) {
    if (k >= n) break;
    const c = text.charCodeAt(k);
    if (c === QUOTE) {
      if (k + 1 < n && text.charCodeAt(k + 1) === QUOTE) {
        lastPair = k;
        k += 2;
        continue;
      }
      return k + 1;
    }
    if (c === BACKSLASH) {
      if (k + 1 >= n) break;
      k += 2;
      continue;
    }
    if (c === LBRACE) {
      if (k + 1 < n && text.charCodeAt(k + 1) === LBRACE) {
        k += 2;
        continue;
      }
      const e = interpolationEnd(text, k, Round.M);
      if (e < 0) break;
      k = e;
      continue;
    }
    k++;
  }
  return lastPair >= 0 ? lastPair + 1 : -1;
}

/**
 * `(^|[^@\\])\$"(?:\\.|\{\{|INTERPOLATION|[^\\"{])*"` (greedy): one way to match; the body
 * spans lines.
 */
const interpolationString = afterStartOrAt(
  "$",
  (c) => c !== AT && c !== BACKSLASH,
  (text, q) => {
    if (!is(text, q + 1, '"')) return -1;
    const n = text.length;
    let k = q + 2;
    for (;;) {
      if (k >= n) return -1;
      const c = text.charCodeAt(k);
      if (c === QUOTE) return k + 1;
      if (c === BACKSLASH) {
        if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) return -1;
        k += 2;
        continue;
      }
      if (c === LBRACE) {
        if (is(text, k + 1, "{")) {
          k += 2;
          continue;
        }
        const e = interpolationEnd(text, k, Round.S);
        if (e < 0) return -1;
        k = e;
        continue;
      }
      k++;
    }
  },
);

/**
 * `((?:^|[^{])(?:\{\{)*)INTERPOLATION`: an interpolation after a run of `{` of odd length (the
 * pairs before it are `{{` escapes; `\{(?!\{)` needs the run's last `{`). The run starts at the
 * text's start (`^`) or after a character that isn't `{`, at `from` or later.
 */
function interpolation(kind: Round): Matcher {
  return (text, from) => {
    for (let a = text.indexOf("{", from); a >= 0; a = text.indexOf("{", a + 1)) {
      // a run's start only
      if (a > 0 && text.charCodeAt(a - 1) === LBRACE) continue;
      let r = a + 1;
      while (r < text.length && text.charCodeAt(r) === LBRACE) r++;
      const ok = a === 0 ? from === 0 : a - 1 >= from;
      if (ok && (r - a) % 2 === 1) {
        const e = interpolationEnd(text, r - 1, kind);
        if (e >= 0) return { index: r - 1, length: e - r + 1 };
      }
      a = r - 1;
    }
    return null;
  };
}

/** `(^\{(?:(?![}:])ROUND)*)(?::[^}\r\n]+)(?=\}$)`: the format string, in a whole interpolation. */
function formatString(kind: Round): Matcher {
  return (text, from) => {
    if (from !== 0 || !is(text, 0, "{")) return null;
    const j = interpolationBodyEnd(text, 1, kind);
    if (!is(text, j, ":")) return null;
    const f = formatEnd(text, j);
    return f >= 0 && f === text.length - 1 && is(text, f, "}") ? { index: j, length: f - j } : null;
  };
}

/** `^\{|\}$` */
const interpolationBraces: Matcher = (text, from) => {
  if (from === 0 && is(text, 0, "{")) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && is(text, last, "}") ? { index: last, length: 1 } : null;
};

/** `^:` */
const leadingColon: Matcher = (text, from) =>
  from === 0 && is(text, 0, ":") ? { index: 0, length: 1 } : null;

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// -------------------------------------------------------------------------------------- strings

/** `'(?:[^\r\n'\\]|\\.|\\[Uux][\da-fA-F]{1,8})'` (greedy) */
const char: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const e = charEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/**
 * `(^|[^$\\])@"(?:""|\\[\s\S]|[^\\"])*"(?!")` (greedy): `""` is taken as a pair, so the string
 * ends at the first single `"` (giving a pair back leaves a quote followed by a quote).
 */
const verbatimString = afterStartOrAt(
  "@",
  (c) => c !== DOLLAR && c !== BACKSLASH,
  (text, q) => {
    if (!is(text, q + 1, '"')) return -1;
    return memoized(memo(text, "csharp-verbatim"), q + 2, (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === QUOTE) return is(text, k + 1, '"') ? k + 2 : { done: k + 1 };
      if (c === BACKSLASH) return k + 1 < text.length ? k + 2 : { done: -1 };
      return k + 1;
    });
  },
);

/** `(^|[^@$\\])"(?:\\.|[^\\"\r\n])*"` (greedy) */
const string = afterStartOrAt(
  '"',
  (c) => c !== AT && c !== DOLLAR && c !== BACKSLASH,
  regularStringEnd,
);

// ------------------------------------------------------------------------------------ namespace

/**
 * `(\b(?:namespace|using)\s+)N(?:\s*\.\s*N)*(?=\s*[;{])`: the names are taken greedily, and
 * only the last can be followed by `;` or `{` (the others by `.`).
 */
const namespace: Matcher = (text, from) =>
  eachWord(text, from, ["namespace", "using"], (s, w) => {
    const k = s + w.length;
    if (!isSpace(at(text, k))) return null;
    const q = skipSpace(text, k);
    let e = nameEnd(text, q);
    if (e < 0) return null;
    for (;;) {
      const d = skipSpace(text, e);
      if (at(text, d) !== DOT) break;
      const n = nameEnd(text, skipSpace(text, d + 1));
      if (n < 0) break;
      e = n;
    }
    const c = at(text, skipSpace(text, e));
    return c === SEMICOLON || c === LBRACE ? { index: q, length: e - q } : null;
  });

// ------------------------------------------------------------------------------ type expression

/**
 * `(\b(?:default|sizeof|typeof)\s*\(\s*(?!\s))(?:[^()\s]|\s(?!\s)|ROUND)*(?=\s*\))`: the body
 * is taken greedily; an earlier end could only be followed by `)` through spaces the body took,
 * which reach the same `)`.
 */
const typeExpressionPattern: Matcher = (text, from) =>
  eachWord(text, from, ["default", "sizeof", "typeof"], (s, w) => {
    const p = skipSpace(text, s + w.length);
    if (at(text, p) !== LPAREN) return null;
    const q = skipSpace(text, p + 1);
    let k = q;
    const n = text.length;
    while (k < n) {
      const c = text.charCodeAt(k);
      if (c === RPAREN) break;
      if (c === LPAREN) {
        const r = roundEnd(text, k);
        if (r < 0) break;
        k = r;
      } else if (isSpace(c)) {
        if (k + 1 < n && isSpace(text.charCodeAt(k + 1))) break;
        k++;
      } else k++;
    }
    return is(text, skipSpace(text, k), ")") ? { index: q, length: k - q } : null;
  });

// ---------------------------------------------------------------------------------- return type

/** `\s*(?:=>|[({]|\.\s*this\s*\[)` at `f` */
function memberNameEnds(text: string, f: number): boolean {
  const t = skipSpace(text, f);
  const c = at(text, t);
  if (c === LPAREN || c === LBRACE) return true;
  if (c === EQUALS) return is(text, t + 1, ">");
  return c === DOT && thisIndexerAt(text, skipSpace(text, t + 1));
}

/** `this\s*\[` at `s` */
function thisIndexerAt(text: string, s: number): boolean {
  return text.startsWith("this", s) && is(text, skipSpace(text, s + 4), "[");
}

/**
 * `(?=\s+(?:IDENTIFIER\s*(?:=>|[({]|\.\s*this\s*\[)|this\s*\[))` at `e`: some end of the
 * identifier is followed by what a member declaration has.
 */
function memberFollows(text: string, e: number): boolean {
  if (!isSpace(at(text, e))) return false;
  const s = skipSpace(text, e);
  return (
    identifierFirst(text, s, (f) => memberNameEnds(text, f), false, "csharp-member") >= 0 ||
    thisIndexerAt(text, s)
  );
}

/** `TYPE_EXPRESSION(?=\s+(?:IDENTIFIER\s*(?:=>|[({]|\.\s*this\s*\[)|this\s*\[))` */
const returnType: Matcher = (text, from) =>
  eachTypeStart(text, from, true, (p) => {
    const end = typeExpressionFirst(text, p, (e) => memberFollows(text, e), "csharp-return");
    return end >= 0 ? { index: p, length: end - p } : null;
  });

/** `(\bnew\s+)TYPE_EXPRESSION(?=\s*[[({])` */
const constructorInvocation: Matcher = (text, from) =>
  eachWord(text, from, ["new"], (s) => {
    if (!isSpace(at(text, s + 3))) return null;
    const q = skipSpace(text, s + 3);
    let end = -1;
    typeExpression(text, q, (e) => {
      const c = at(text, skipSpace(text, e));
      if (c !== LBRACKET && c !== LPAREN && c !== LBRACE) return false;
      end = e;
      return true;
    });
    return end >= 0 ? { index: q, length: end - q } : null;
  });

/** `N\s*G(?=\s*\()` */
const genericMethod: Matcher = (text, from) => {
  // from one `<` to the next: the name before each (names before `<`s in order are in order)
  for (let q = text.indexOf("<", from); q >= 0; q = text.indexOf("<", q + 1)) {
    let r = q;
    while (r > from && isSpace(text.charCodeAt(r - 1))) r--;
    let w = r;
    while (w > from && isWord(text.charCodeAt(w - 1))) w--;
    if (w === r) continue;
    // `@name` starts at the `@`
    const p = w > from && text.charCodeAt(w - 1) === AT ? w - 1 : w;
    if (nameEnd(text, p) !== r) continue;
    const g = genericEnd(text, q);
    if (g >= 0 && is(text, skipSpace(text, g), "(")) return { index: p, length: g - p };
  }
  return null;
};

/** `^N` */
const leadingName: Matcher = (text, from) => {
  if (from !== 0) return null;
  const n = nameEnd(text, 0);
  return n >= 0 ? { index: 0, length: n } : null;
};

/** `<(?:[^<>;=+\-*\/%&|^]|<…>)*>` */
const generic: Matcher = (text, from) => {
  for (let k = text.indexOf("<", from); k >= 0; k = text.indexOf("<", k + 1)) {
    const e = genericEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
  }
  return null;
};

// ------------------------------------------------------------------------------------ type list

const TYPE_DECLARATIONS = ["class", "enum", "interface", "record", "struct"];

/** `new\s*\(\s*\)` at `k`: its end, or -1. */
function newConstraintEnd(text: string, k: number): number {
  if (!text.startsWith("new", k)) return -1;
  const p = skipSpace(text, k + 3);
  if (at(text, p) !== LPAREN) return -1;
  const q = skipSpace(text, p + 1);
  return at(text, q) === RPAREN ? q + 1 : -1;
}

/** `(?:TYPE_EXPRESSION|KEYWORD|new\s*\(\s*\))` at `k`: its ends in order. */
function typeListElementEnds(text: string, k: number): number[] {
  const ends = allEnds(typeExpression, text, k);
  const kw = keywordLength(text, k, ALL);
  if (kw) ends.push(k + kw);
  const nc = newConstraintEnd(text, k);
  if (nc >= 0) ends.push(nc);
  return ends;
}

/** `(?=\s*(?:where|[{;]|=>|$))` at `k` */
function typeListFollows(text: string, k: number): boolean {
  const s = skipSpace(text, k);
  if (s === text.length) return true;
  const c = text.charCodeAt(s);
  return (
    c === LBRACE ||
    c === SEMICOLON ||
    (c === EQUALS && is(text, s + 1, ">")) ||
    text.startsWith("where", s)
  );
}

/**
 * The types after `:` at `g`:
 * `(?:TX|KEYWORD|GENERIC_NAME\s*ROUND|new\s*\(\s*\))(?:\s*,\s*(?:TX|KEYWORD|new\s*\(\s*\)))*`
 * and the lookahead: their end, or -1.
 */
function typeListEnd(text: string, g: number): number {
  const first = allEnds(typeExpression, text, g);
  const kw = keywordLength(text, g, ALL);
  if (kw) first.push(g + kw);
  genericName(text, g, (e) => {
    const p = skipSpace(text, e);
    const r = at(text, p) === LPAREN ? roundEnd(text, p) : -1;
    if (r >= 0) first.push(r);
    return false;
  });
  const nc = newConstraintEnd(text, g);
  if (nc >= 0) first.push(nc);
  return listEnd(
    first,
    (pos) => {
      const s = skipSpace(text, pos);
      return at(text, s) === COMMA ? typeListElementEnds(text, skipSpace(text, s + 1)) : [];
    },
    (pos) => typeListFollows(text, pos),
  );
}

/**
 * `\b((?:DECLARATION\s+GENERIC_NAME|record\s+GENERIC_NAME\s*ROUND|where\s+N)\s*:\s*)TYPES`: the
 * three heads in order, each with the types after its `:`.
 */
const typeList: Matcher = (text, from) =>
  eachWord(text, from, [...TYPE_DECLARATIONS, "where"], (s, w) => {
    const k = s + w.length;
    if (!isSpace(at(text, k))) return null;
    const q = skipSpace(text, k);
    let match: Match | null = null;
    const afterHead = (e: number) => {
      const t = skipSpace(text, e);
      if (at(text, t) !== COLON) return false;
      const g = skipSpace(text, t + 1);
      const end = typeListEnd(text, g);
      if (end < 0) return false;
      match = { index: g, length: end - g };
      return true;
    };
    if (w === "where") {
      const n = nameEnd(text, q);
      if (n >= 0) afterHead(n);
      return match;
    }
    if (genericName(text, q, afterHead)) return match;
    if (w === "record") {
      genericName(text, q, (e) => {
        const p = skipSpace(text, e);
        if (at(text, p) !== LPAREN) return false;
        const r = roundEnd(text, p);
        return r >= 0 && afterHead(r);
      });
    }
    return match;
  });

/** `(^(?!new\s*\()GENERIC_NAME\s*)ROUND` (greedy) */
const recordArguments: Matcher = (text, from) => {
  if (from !== 0) return null;
  if (text.startsWith("new", 0) && is(text, skipSpace(text, 3), "(")) return null;
  let match: Match | null = null;
  genericName(text, 0, (e) => {
    const p = skipSpace(text, e);
    if (at(text, p) !== LPAREN) return false;
    const r = roundEnd(text, p);
    if (r < 0) return false;
    match = { index: p, length: r - p };
    return true;
  });
  return match;
};

// --------------------------------------------------------------------------------- preprocessor

/** `(^[\t ]*)#.*` (`m`): a `#` after a line's indentation (the line starting at `from` or later). */
const preprocessor: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    let ls = q;
    while (ls > 0) {
      const c = text.charCodeAt(ls - 1);
      if (c !== 0x20 && c !== 0x09) break;
      ls--;
    }
    if (ls < from || !isLineStart(text, ls)) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

const DIRECTIVES = [
  "define",
  "elif",
  "else",
  "endif",
  "endregion",
  "error",
  "if",
  "line",
  "nullable",
  "pragma",
  "region",
  "undef",
  "warning",
];

/** `(#)\b(?:define|…|warning)\b` */
const directive: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    const e = wordEnd(text, q + 1);
    if (e === q + 1) continue;
    for (const w of DIRECTIVES) {
      if (w.length === e - q - 1 && text.startsWith(w, q + 1))
        return { index: q + 1, length: w.length };
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------ attribute

const ATTRIBUTE_TARGETS = [
  "assembly",
  "event",
  "field",
  "method",
  "module",
  "param",
  "property",
  "return",
  "type",
];

/** The target word (`\b(?:assembly|…|type)\b`) at `k`: its end, or -1. */
function attributeTargetEnd(text: string, k: number): number {
  if (!wordStart(text, k)) return -1;
  const e = wordEnd(text, k);
  for (const w of ATTRIBUTE_TARGETS) {
    if (w.length === e - k && text.startsWith(w, k)) return e;
  }
  return -1;
}

/** `IDENTIFIER(?:\s*\(ROUND_EXPRESSION*\))?` at `k`: its ends in order. */
function attributeEnds(text: string, k: number): number[] {
  const ends: number[] = [];
  identifier(text, k, (e) => {
    const a = argumentsEnd(text, skipSpace(text, e));
    if (a >= 0) ends.push(a);
    ends.push(e);
    return false;
  });
  return ends;
}

/** `(?:\s*,\s*ATTRIBUTE)*(?=\s*\])` after the first attribute at `k`, its ends `first`. */
function attributeListEnd(text: string, first: number[]): number {
  return listEnd(
    first,
    (pos) => {
      const s = skipSpace(text, pos);
      return at(text, s) === COMMA ? attributeEnds(text, skipSpace(text, s + 1)) : [];
    },
    (pos) => is(text, skipSpace(text, pos), "]"),
  );
}

/** `[^\s\w>)?]` */
function isAttributeLookbehind(c: number): boolean {
  return !isSpace(c) && !isWord(c) && c !== GT && c !== RPAREN && c !== QUESTION;
}

/**
 * `((?:^|[^\s\w>)?])\s*\[\s*)(?:TARGET\s*:\s*)?ATTRIBUTE(?:\s*,\s*ATTRIBUTE)*(?=\s*\])`
 * (greedy). Each `[` has one place its lookbehind can start: the character before the spaces
 * before it (or the text's start), so `[`s in order give the starts in order.
 */
const attribute: Matcher = (text, from) => {
  for (let q = text.indexOf("[", from); q >= 0; q = text.indexOf("[", q + 1)) {
    let r = q;
    while (r > 0 && isSpace(text.charCodeAt(r - 1))) r--;
    if (r === 0 ? from !== 0 : r - 1 < from || !isAttributeLookbehind(text.charCodeAt(r - 1)))
      continue;
    const t = skipSpace(text, q + 1);
    const target = attributeTargetEnd(text, t);
    if (target >= 0) {
      const c = skipSpace(text, target);
      if (at(text, c) === COLON) {
        const u = skipSpace(text, c + 1);
        const end = attributeListEnd(text, attributeEnds(text, u));
        if (end >= 0) return { index: t, length: end - t };
      }
    }
    const end = attributeListEnd(text, attributeEnds(text, t));
    if (end >= 0) return { index: t, length: end - t };
  }
  return null;
};

/** `^TARGET(?=\s*:)` */
const attributeTarget: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = attributeTargetEnd(text, 0);
  return e >= 0 && is(text, skipSpace(text, e), ":") ? { index: 0, length: e } : null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * The patterns after `using`: `(\busing\s+static\s+)IDENTIFIER(?=\s*;)`,
 * `(\busing\s+N\s*=\s*)TYPE_EXPRESSION(?=\s*;)` and `(\busing\s+)N(?=\s*=)`.
 */
function afterUsing(core: (text: string, q: number) => Match | null): Matcher {
  return (text, from) =>
    eachPrefix(text, from, "using", (s) => {
      if (!isSpace(at(text, s + 5))) return null;
      return core(text, skipSpace(text, s + 5));
    });
}

/** The first end `ends` gives at `q` that `ok` accepts, as a match from `q`. */
function firstAccepted(
  ends: Ends,
  text: string,
  q: number,
  ok: (e: number) => boolean,
): Match | null {
  let end = -1;
  ends(text, q, (e) => {
    if (!ok(e)) return false;
    end = e;
    return true;
  });
  return end >= 0 ? { index: q, length: end - q } : null;
}

const semicolonFollows = (text: string) => (e: number) => is(text, skipSpace(text, e), ";");

const usingStatic = afterUsing((text, q) => {
  if (!text.startsWith("static", q) || !isSpace(at(text, q + 6))) return null;
  return firstAccepted(identifier, text, skipSpace(text, q + 6), semicolonFollows(text));
});

const usingAliasType = afterUsing((text, q) => {
  const n = nameEnd(text, q);
  if (n < 0) return null;
  const e = skipSpace(text, n);
  if (!is(text, e, "=")) return null;
  return firstAccepted(typeExpression, text, skipSpace(text, e + 1), semicolonFollows(text));
});

const usingAlias = afterUsing((text, q) => {
  const n = nameEnd(text, q);
  return n >= 0 && is(text, skipSpace(text, n), "=") ? { index: q, length: n - q } : null;
});

/** `(\bDECLARATION\s+)GENERIC_NAME`, greedily */
const declaredName: Matcher = (text, from) =>
  eachWord(text, from, TYPE_DECLARATIONS, (s, w) => {
    if (!isSpace(at(text, s + w.length))) return null;
    const q = skipSpace(text, s + w.length);
    const e = firstEnd(genericName, text, q);
    return e >= 0 ? { index: q, length: e - q } : null;
  });

/** `(\bcatch\s*\(\s*)IDENTIFIER`, greedily */
const caughtName: Matcher = (text, from) =>
  eachPrefix(text, from, "catch", (s) => {
    const p = skipSpace(text, s + 5);
    if (at(text, p) !== LPAREN) return null;
    const q = skipSpace(text, p + 1);
    const e = firstEnd(identifier, text, q);
    return e >= 0 ? { index: q, length: e - q } : null;
  });

/** `(\bwhere\s+)N` */
const constrainedName: Matcher = (text, from) =>
  eachPrefix(text, from, "where", (s) => {
    if (!isSpace(at(text, s + 5))) return null;
    const q = skipSpace(text, s + 5);
    const n = nameEnd(text, q);
    return n >= 0 ? { index: q, length: n - q } : null;
  });

/**
 * `(\b(?:is(?:\s+not)?|as)\s+)TYPE_EXPRESSION_WITHOUT_TUPLE`, greedily: after `is not`, then
 * (given back) after `is`.
 */
const testedName: Matcher = (text, from) =>
  eachWord(text, from, ["is", "as"], (s, w) => {
    if (!isSpace(at(text, s + 2))) return null;
    const u = skipSpace(text, s + 2);
    if (w === "is" && text.startsWith("not", u) && isSpace(at(text, u + 3))) {
      const q = skipSpace(text, u + 3);
      const e = firstEnd(typeExpressionWithoutTuple, text, q);
      if (e >= 0) return { index: q, length: e - q };
    }
    const e = firstEnd(typeExpressionWithoutTuple, text, u);
    return e >= 0 ? { index: u, length: e - u } : null;
  });

const DECLARATION_END = charSet("=,;:{)]");

/**
 * `(?=\s+(?!NON_CONTEXTUAL_KEYWORD|with\s*\{)N(?:\s*[=,;:{)\]]|\s+(?:in|when)\b))` at `e`: a
 * declared name follows.
 */
function declarationFollows(text: string, e: number): boolean {
  if (!isSpace(at(text, e))) return false;
  const s = skipSpace(text, e);
  if (keywordLength(text, s, NON_CONTEXTUAL)) return false;
  if (text.startsWith("with", s) && is(text, skipSpace(text, s + 4), "{")) return false;
  const n = nameEnd(text, s);
  if (n < 0) return false;
  const t = skipSpace(text, n);
  if (inSet(DECLARATION_END, at(text, t))) return true;
  if (t === n) return false;
  const w = wordEnd(text, t);
  return (w - t === 2 && text.startsWith("in", t)) || (w - t === 4 && text.startsWith("when", t));
}

/** `\bTYPE_EXPRESSION(?=\s+…N…)`: a variable, field or parameter's type. */
const declaredType: Matcher = (text, from) =>
  eachTypeStart(text, from, true, (p) => {
    if (!isBoundary(text, p)) return null;
    const end = typeExpressionFirst(text, p, (e) => declarationFollows(text, e), "csharp-declared");
    return end >= 0 ? { index: p, length: end - p } : null;
  });

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f]` with `i` */
const isHexDigit = isHex;
const isBinary = (c: number) => c === 0x30 || c === 0x31;

/**
 * `(?:[dflmu]|lu|ul)?\b` (`i`) at `e`: the end of a match, or -1. The suffix is tried as one
 * letter, then `lu`, then `ul`, then none, each needing `\b` after it.
 */
function suffixEnd(text: string, e: number): number {
  const c = at(text, e) | 0x20;
  if (c === 0x64 || c === 0x66 || c === 0x6c || c === 0x6d || c === 0x75) {
    if (isBoundary(text, e + 1)) return e + 1;
  }
  const d = at(text, e + 1) | 0x20;
  if ((c === 0x6c && d === 0x75) || (c === 0x75 && d === 0x6c)) {
    if (isBoundary(text, e + 2)) return e + 2;
  }
  return isBoundary(text, e) ? e : -1;
}

/**
 * `\d+(?:_+\d+)*` at `k`, with `then` after it: the ends the regex tries, the longest first and
 * then each shorter one that ends after a digit.
 */
function digitGroups(text: string, k: number, then: (e: number) => number): number {
  if (!isDigit(at(text, k))) return -1;
  let e = k;
  for (;;) {
    while (isDigit(at(text, e))) e++;
    let u = e;
    while (at(text, u) === 0x5f) u++;
    if (u > e && isDigit(at(text, u))) e = u;
    else break;
  }
  for (let j = e; j > k; j--) {
    if (!isDigit(text.charCodeAt(j - 1))) continue;
    const r = then(j);
    if (r >= 0) return r;
  }
  return -1;
}

/** `(?:e[-+]?\d+(?:_+\d+)*)?` (`i`) at `e`, then the suffix: the end of a match, or -1. */
function exponentThenSuffix(text: string, e: number): number {
  if ((at(text, e) | 0x20) === 0x65) {
    const s = at(text, e + 1);
    const k = s === 0x2b || s === 0x2d ? e + 2 : e + 1;
    const r = digitGroups(text, k, (j) => suffixEnd(text, j));
    if (r >= 0) return r;
  }
  return suffixEnd(text, e);
}

/** The number alternatives at `p`, a word start with a digit: the end of a match, or -1. */
function numberAt(text: string, p: number): number {
  if (text.charCodeAt(p) === 0x30) {
    const x = at(text, p + 1) | 0x20;
    if (x === 0x78 || x === 0x62) {
      const ok = x === 0x78 ? isHexDigit : isBinary;
      let r = p + 2;
      while (r < text.length && (ok(text.charCodeAt(r)) || text.charCodeAt(r) === 0x5f)) r++;
      for (let e = r; e > p + 2; e--) {
        if (!ok(text.charCodeAt(e - 1))) continue;
        const end = suffixEnd(text, e);
        if (end >= 0) return end;
      }
    }
  }
  return digitGroups(text, p, (e) => {
    if (at(text, e) === DOT && isDigit(at(text, e + 1))) {
      const r = digitGroups(text, e + 1, (f) => exponentThenSuffix(text, f));
      if (r >= 0) return r;
    }
    return exponentThenSuffix(text, e);
  });
}

/**
 * `(?:\b0(?:x[\da-f_]*[\da-f]|b[01_]*[01])|(?:\B\.\d+(?:_+\d+)*|\b\d+(?:_+\d+)*(?:\.\d+(?:_+\d+)*)?)(?:e[-+]?\d+(?:_+\d+)*)?)(?:[dflmu]|lu|ul)?\b`
 * (`i`): a word start with a digit, or a `.` with no word character before it and a digit after.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === DOT) {
      if (isDigit(at(text, i + 1)) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        const end = digitGroups(text, i + 1, (e) => exponentThenSuffix(text, e));
        if (end >= 0) return { index: i, length: end - i };
      }
      continue;
    }
    if (!isWord(c)) continue;
    if (isDigit(c) && wordStart(text, i)) {
      const end = numberAt(text, i);
      if (end >= 0) return { index: i, length: end - i };
    }
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// ---------------------------------------------------------------------------------- operators

/** `>>=?|<<=?|[-=]>|([-+&|])\1|~|\?\?=?|[-+*\/%&|^!=<>]=?` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  const c = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (c) {
    case 0x3e: // >
    case 0x3c: // <
      if (d === c) return is(text, i + 2, "=") ? 3 : 2;
      return d === EQUALS ? 2 : 1;
    case 0x2d: // -
      return d === GT || d === c || d === EQUALS ? 2 : 1;
    case EQUALS:
      return d === GT || d === EQUALS ? 2 : 1;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return d === c || d === EQUALS ? 2 : 1;
    case 0x7e: // ~
      return 1;
    case QUESTION:
      if (d !== QUESTION) return 0;
      return is(text, i + 2, "=") ? 3 : 2;
    case STAR:
    case SLASH:
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
      return d === EQUALS ? 2 : 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const length = operatorLength(text, i);
    if (length) return { index: i, length };
  }
  return null;
};

/** `\?\.?|::|[{}[\];(),.:]` */
const PUNCTUATION = charSet("{}[];(),.:");
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === QUESTION) return { index: i, length: is(text, i + 1, ".") ? 2 : 1 };
    if (c === COLON) return { index: i, length: is(text, i + 1, ":") ? 2 : 1 };
    if (c < 128 && PUNCTUATION[c]) return { index: i, length: 1 };
  }
  return null;
};

/** `([(,]\s*)N(?=\s*:)` */
const namedParameter: Matcher = (text, from) => {
  const n = text.length;
  for (let b = from; b < n; b++) {
    const c = text.charCodeAt(b);
    if (c !== LPAREN && c !== COMMA) continue;
    const q = skipSpace(text, b + 1);
    const e = nameEnd(text, q);
    if (e >= 0 && is(text, skipSpace(text, e), ":")) return { index: q, length: e - q };
  }
  return null;
};

/** `\/\/\/.*` (greedy) */
const docComment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "///", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 3) - q };
};

// -------------------------------------------------------------------------------------- grammar

export const csharp: Grammar = {};

/** `typeInside`: the keywords and punctuation of a type. */
const typeInside: Grammar = {
  keyword: { match: keyword },
  punctuation: { match: oneOf("<>()?,.:[]") },
};

const dot: Grammar = { punctuation: { match: literal(".") } };

function interpolationInside(kind: Round): Grammar {
  return {
    interpolation: {
      match: interpolation(kind),
      inside: {
        "format-string": {
          match: formatString(kind),
          inside: { punctuation: { match: leadingColon } },
        },
        punctuation: { match: interpolationBraces },
        expression: { match: rest, alias: "language-csharp", inside: csharp },
      },
    },
    string: { match: rest },
  };
}

Object.assign(csharp, {
  "doc-comment": {
    match: docComment,
    greedy: true,
    alias: "comment",
    inside: { tag: markup.tag as Pattern },
  },
  comment: [
    { match: clike.blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  "interpolation-string": [
    { match: verbatimInterpolationString, greedy: true, inside: interpolationInside(Round.M) },
    { match: interpolationString, greedy: true, inside: interpolationInside(Round.S) },
  ],
  char: { match: char, greedy: true },
  string: [
    { match: verbatimString, greedy: true },
    { match: string, greedy: true },
  ],
  namespace: { match: namespace, inside: dot },
  "type-expression": { match: typeExpressionPattern, alias: "class-name", inside: typeInside },
  "return-type": { match: returnType, inside: typeInside, alias: "class-name" },
  "constructor-invocation": {
    match: constructorInvocation,
    inside: typeInside,
    alias: "class-name",
  },
  "generic-method": {
    match: genericMethod,
    inside: {
      function: { match: leadingName },
      generic: { match: generic, alias: "class-name", inside: typeInside },
    },
  },
  "type-list": {
    match: typeList,
    inside: {
      "record-arguments": { match: recordArguments, greedy: true, inside: csharp },
      keyword: { match: keyword },
      "class-name": {
        match: leftmost(typeExpression, true),
        greedy: true,
        inside: typeInside,
      },
      punctuation: { match: oneOf(",()") },
    },
  },
  preprocessor: {
    match: preprocessor,
    alias: "property",
    inside: { directive: { match: directive, alias: "keyword" } },
  },
  attribute: {
    match: attribute,
    greedy: true,
    inside: {
      target: { match: attributeTarget, alias: "keyword" },
      "attribute-arguments": { match: attributeArguments, inside: csharp },
      "class-name": { match: leftmost(identifier, false), inside: dot },
      punctuation: { match: oneOf(":,") },
    },
  },
  "class-name": [
    { match: usingStatic, inside: typeInside },
    { match: usingAliasType, inside: typeInside },
    { match: usingAlias },
    { match: declaredName, inside: typeInside },
    { match: caughtName, inside: typeInside },
    { match: constrainedName },
    { match: testedName, inside: typeInside },
    { match: declaredType, inside: typeInside },
  ],
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  function: { match: clike.function },
  range: { match: literal(".."), alias: "operator" },
  number: { match: number },
  operator: { match: operator },
  "named-parameter": { match: namedParameter, alias: "punctuation" },
  punctuation: { match: punctuation },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "csharp", grammar: csharp };
