// Regular expressions as Obsidian has them: prism-regex.js (Prism's id `regex`: a fence language,
// not JavaScript's regex literals). Token types in Obsidian's order. No pattern is greedy, and no
// other component changes the grammar or hooks into it.
import { isDigit, isLineTerminator } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { literal } from "../core/match";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const DASH = 0x2d;
const LT = 0x3c;
const GT = 0x3e;
const APOSTROPHE = 0x27;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** The code unit at `i`, or -1 past the end. */
function code(text: string, i: number): number {
  return i < text.length ? text.charCodeAt(i) : -1;
}

/** `[\da-fA-F]` */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
/** `[0-7]` */
const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
/** `[a-zA-Z]` */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[^<>']` (any other character, line terminators too) */
const isNameChar = (c: number) => c >= 0 && c !== LT && c !== GT && c !== APOSTROPHE;
/** `[idmnsuxU]` (no `i` flag: only `U` in upper case) */
const isFlag = (c: number) =>
  c === 0x69 ||
  c === 0x64 ||
  c === 0x6d ||
  c === 0x6e ||
  c === 0x73 ||
  c === 0x75 ||
  c === 0x78 ||
  c === 0x55;

/** The end of the run of `ok` characters from `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `count` characters from `i` are all `ok`. */
function all(text: string, i: number, count: number, ok: (c: number) => boolean): boolean {
  if (i + count > text.length) return false;
  for (let k = 0; k < count; k++) if (!ok(text.charCodeAt(i + k))) return false;
  return true;
}

// ---------------------------------------------------------------------------------------- escapes

/**
 * The ends of `(?:x[\da-fA-F]{2}|u[\da-fA-F]{4}|u\{[\da-fA-F]+\}|0[0-7]{0,2}|[123][0-7]{2}|
 * c[a-zA-Z]|.)` at `j` (after the backslash), in the order the regex tries them: each
 * alternative's end, `0[0-7]{0,2}` longest first. `visit(end)` returns true to stop there.
 */
function escapeEnds(text: string, j: number, visit: (end: number) => boolean): void {
  const c = code(text, j);
  if (c < 0) return;
  if (c === 0x78 && all(text, j + 1, 2, isHex) && visit(j + 3)) return;
  if (c === 0x75) {
    if (all(text, j + 1, 4, isHex) && visit(j + 5)) return;
    if (code(text, j + 1) === OPEN_BRACE) {
      const e = runEnd(text, j + 2, isHex);
      if (e > j + 2 && code(text, e) === CLOSE_BRACE && visit(e + 1)) return;
    }
  }
  if (c === 0x30) {
    let n = 0;
    while (n < 2 && isOctal(code(text, j + 1 + n))) n++;
    for (; n >= 0; n--) if (visit(j + 1 + n)) return;
  }
  if (c >= 0x31 && c <= 0x33 && all(text, j + 1, 2, isOctal) && visit(j + 3)) return;
  if (c === 0x63 && isLetter(code(text, j + 1)) && visit(j + 2)) return;
  if (!isLineTerminator(c)) visit(j + 1);
}

/** The end of the escape's first alternative at `j` (after the backslash), or -1. */
function escapeEnd(text: string, j: number): number {
  let end = -1;
  escapeEnds(text, j, (e) => ((end = e), true));
  return end;
}

/** `escape`: a backslash and the escape after it. */
const escape: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const end = escapeEnd(text, s + 1);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `\\[\\(){}[\]^$+*?|.]` */
const specialEscape: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const n = text[s + 1];
    if (n !== undefined && "\\(){}[]^$+*?|.".includes(n)) return { index: s, length: 2 };
  }
  return null;
};

// ----------------------------------------------------------------------------------- char sets

/** `\\[wsd]|\\p\{[^{}]+\}` (`i`: ASCII folding) at a backslash `s`: the end, or -1. */
function charSetEnd(text: string, s: number): number {
  const c = code(text, s + 1) | 0x20; // ASCII letters to lower case (others never match)
  if (c === 0x77 || c === 0x73 || c === 0x64) return s + 2;
  if (c === 0x70 && code(text, s + 2) === OPEN_BRACE) {
    const e = runEnd(text, s + 3, (d) => d !== OPEN_BRACE && d !== CLOSE_BRACE);
    if (e > s + 3 && code(text, e) === CLOSE_BRACE) return e + 1;
  }
  return -1;
}

/** `\.|\\[wsd]|\\p\{[^{}]+\}` (i flag) */
const charSet: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2e) return { index: s, length: 1 };
    if (c === BACKSLASH) {
      const end = charSetEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/** `\\[wsd]|\\p\{[^{}]+\}` (i flag) */
const charSetWithoutDot: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const end = charSetEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// -------------------------------------------------------------------------------- char classes

/**
 * The body of a char class from `k` (after its `[`): `(?:[^\\\]]|\\[\s\S])*\]`, the end after
 * the `]`, or -1. No unit starts with `]`, so giving units back never puts one next: the first
 * `]` that isn't escaped closes it, and a backslash at the end fails it.
 */
function charClassEnd(text: string, k: number): number {
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === BACKSLASH) k += 2;
    else if (c === 0x5d) return k + 1;
    else k++;
  }
  return -1;
}

/**
 * `((?:^|[^\\])(?:\\\\)*)\[…\]`: a `[` after an even run of backslashes, which follows the
 * start of the text (`^`) or a character that isn't a backslash; the lookbehind starts at
 * `from` or later. Each start of the regex finds one `[` (the run is all backslashes), and later
 * starts find later `[`s, so trying the `[`s in order is trying the starts in order.
 *
 * Linear without a memo: a body that fails runs to the end of the text, and it passes the
 * position after every later `[` (a `[` is one unit, or the second half of `\[`), so the bodies
 * of all later `[`s fail too. A body that closes is the match, and the next search starts after
 * it: the bodies scanned never overlap.
 */
const charClass: Matcher = (text, from) => {
  for (let q = text.indexOf("[", from); q >= 0; q = text.indexOf("[", q + 1)) {
    let p = q;
    while (p > 0 && text.charCodeAt(p - 1) === BACKSLASH) p--;
    if ((q - p) % 2 !== 0) continue;
    // the regex's start: `^` at 0, or the character before the run
    if (p === 0 ? from !== 0 : p - 1 < from) continue;
    const end = charClassEnd(text, q + 1);
    return end < 0 ? null : { index: q, length: end - q };
  }
  return null;
};

/** `(^\[)\^` */
const charClassNegation: Matcher = (text, from) =>
  from === 0 && text.startsWith("[^") ? { index: 1, length: 1 } : null;

/** `^\[|\]$` */
const charClassPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("[")) return { index: 0, length: 1 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === 0x5d ? { index: last, length: 1 } : null;
};

/** The second `(?:[^\\-]|\\(?:escape))` of a range at `j`: its end, or -1. */
function rangeCharEnd(text: string, j: number): number {
  const c = code(text, j);
  if (c < 0 || c === DASH) return -1;
  return c === BACKSLASH ? escapeEnd(text, j + 1) : j + 1;
}

/**
 * `(?:[^\\-]|\\(?:escape))-(?:[^\\-]|\\(?:escape))`. An escape's alternatives are tried in
 * order until one is followed by `-` and a second range character.
 */
const range: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === DASH) continue;
    if (c !== BACKSLASH) {
      if (code(text, s + 1) === DASH) {
        const end = rangeCharEnd(text, s + 2);
        if (end >= 0) return { index: s, length: end - s };
      }
      continue;
    }
    let end = -1;
    escapeEnds(text, s + 1, (e) => {
      if (code(text, e) !== DASH) return false;
      end = rangeCharEnd(text, e + 1);
      return end >= 0;
    });
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ------------------------------------------------------------------------- groups and the rest

/** `(<|')[^<>']+(?=[>']$)`: a name that runs to the `>` or `'` that ends the text. */
const groupNameMatch: Matcher = (text, from) => {
  const last = text.length - 1;
  const c = code(text, last);
  if (last < 1 || (c !== GT && c !== APOSTROPHE)) return null;
  for (let s = from; s < last; s++) {
    const d = text.charCodeAt(s);
    if (d !== LT && d !== APOSTROPHE) continue;
    const e = runEnd(text, s + 1, isNameChar);
    if (e > s + 1 && e === last) return { index: s + 1, length: e - s - 1 };
    s = e - 1;
  }
  return null;
};

/** `\\(?![123][0-7]{2})[1-9]` */
const numberedBackreference: Matcher = (text, from) => {
  for (let s = text.indexOf("\\", from); s >= 0; s = text.indexOf("\\", s + 1)) {
    const d = code(text, s + 1);
    if (d < 0x31 || d > 0x39) continue;
    if (d <= 0x33 && all(text, s + 2, 2, isOctal)) continue;
    return { index: s, length: 2 };
  }
  return null;
};

/** `\\k<[^<>']+>` */
const namedBackreference: Matcher = (text, from) => {
  for (let s = text.indexOf("\\k<", from); s >= 0; s = text.indexOf("\\k<", s + 1)) {
    const e = runEnd(text, s + 3, isNameChar);
    if (e > s + 3 && code(text, e) === GT) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `[$^]|\\[ABbGZz]` */
const anchor: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x24 || c === 0x5e) return { index: s, length: 1 };
    if (c === BACKSLASH) {
      const n = text[s + 1];
      if (n !== undefined && "ABbGZz".includes(n)) return { index: s, length: 2 };
    }
  }
  return null;
};

/**
 * `\((?:\?(?:<[^<>']+>|'[^<>']+'|[>:]|<?[=!]|[idmnsuxU]+(?:-[idmnsuxU]+)?:?))?` at a `(` `q`:
 * the end (the optional part is tried first, its alternatives in order).
 */
function groupEnd(text: string, q: number): number {
  if (code(text, q + 1) !== 0x3f) return q + 1;
  const j = q + 2;
  const c = code(text, j);
  if (c === LT || c === APOSTROPHE) {
    const e = runEnd(text, j + 1, isNameChar);
    if (e > j + 1 && code(text, e) === (c === LT ? GT : APOSTROPHE)) return e + 1;
  }
  if (c === GT || c === 0x3a) return j + 1;
  if (c === LT) {
    const n = code(text, j + 1);
    if (n === 0x3d || n === 0x21) return j + 2;
  }
  if (c === 0x3d || c === 0x21) return j + 1;
  let e = runEnd(text, j, isFlag);
  if (e > j) {
    if (code(text, e) === DASH) {
      const f = runEnd(text, e + 1, isFlag);
      if (f > e + 1) e = f;
    }
    return code(text, e) === 0x3a ? e + 1 : e;
  }
  return q + 1;
}

const groupOpen: Matcher = (text, from) => {
  const q = text.indexOf("(", from);
  return q < 0 ? null : { index: q, length: groupEnd(text, q) - q };
};

/** `(?:[+*?]|\{\d+(?:,\d*)?\})[?+]?` */
const quantifier: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    let e = -1;
    if (c === 0x2b || c === 0x2a || c === 0x3f) e = s + 1;
    else if (c === OPEN_BRACE) {
      const d = runEnd(text, s + 1, isDigit);
      if (d > s + 1) {
        const f = code(text, d) === 0x2c ? runEnd(text, d + 1, isDigit) : d;
        if (code(text, f) === CLOSE_BRACE) e = f + 1;
      }
    }
    if (e < 0) continue;
    const n = code(text, e);
    return { index: s, length: (n === 0x3f || n === 0x2b ? e + 1 : e) - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

// one object where Prism's is one (prism-regex.js's variables)
const specialEscapePattern: Pattern = { match: specialEscape, alias: "escape" };
const escapePattern: Pattern = { match: escape };
const groupName: Pattern = { match: groupNameMatch, alias: "variable" };

export const regex: Grammar = {
  "char-class": {
    match: charClass,
    inside: {
      "char-class-negation": { match: charClassNegation, alias: "operator" },
      "char-class-punctuation": { match: charClassPunctuation, alias: "punctuation" },
      range: {
        match: range,
        inside: {
          escape: escapePattern,
          "range-punctuation": { match: literal("-"), alias: "operator" },
        },
      },
      "special-escape": specialEscapePattern,
      "char-set": { match: charSetWithoutDot, alias: "class-name" },
      escape: escapePattern,
    },
  },
  "special-escape": specialEscapePattern,
  "char-set": { match: charSet, alias: "class-name" },
  backreference: [
    { match: numberedBackreference, alias: "keyword" },
    { match: namedBackreference, alias: "keyword", inside: { "group-name": groupName } },
  ],
  anchor: { match: anchor, alias: "function" },
  escape: escapePattern,
  group: [
    { match: groupOpen, alias: "punctuation", inside: { "group-name": groupName } },
    { match: literal(")"), alias: "punctuation" },
  ],
  quantifier: { match: quantifier, alias: "number" },
  alternation: { match: literal("|"), alias: "keyword" },
};

export const definition: LanguageDefinition = { prism: "regex", grammar: regex };
