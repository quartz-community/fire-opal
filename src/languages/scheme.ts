// Scheme as Obsidian has it: prism-scheme.js (no other component changes it, no hook). Token
// types in Obsidian's order. Greedy: `string`, `symbol`, `char` and `identifier`. Racket
// (prism-racket.js) extends this grammar: its matchers are exported as `schemeMatchers`.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { BUILTINS, KEYWORDS } from "./scheme-words";

const HASH = 0x23;
const SEMI = 0x3b;
const BAR = 0x7c;
const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const QUOTE = 0x27;
const BACKTICK = 0x60;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const DOT = 0x2e;
const SLASH = 0x2f;
const PLUS = 0x2b;
const MINUS = 0x2d;
const AT = 0x40;

const isBracket = (c: number) =>
  c === OPEN_PAREN || c === CLOSE_PAREN || c === OPEN_BRACKET || c === CLOSE_BRACKET;

/** `[()\[\]\s]` for ASCII */
const DELIMITER = new Uint8Array(128);
for (let c = 0; c < 128; c++) DELIMITER[c] = isBracket(c) || isSpace(c) ? 1 : 0;

/** `[()\[\]\s]` */
const isDelimiter = (c: number) => (c < 128 ? DELIMITER[c] === 1 : isSpace(c));

/** `(?=[()\[\]\s]|$)` at `i` (`$` without `m`: the end of the text). */
function closes(text: string, i: number): boolean {
  return i >= text.length || isDelimiter(text.charCodeAt(i));
}

/** `[^|()\[\]'\s]`: a character of a name (a called function, a lambda's parameter). */
const isNameChar = (c: number) => c !== BAR && c !== QUOTE && !isDelimiter(c);

/** The end of the `[^|()\[\]'\s]*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
  return i;
}

/** An end in the text `offset` into which a fragment of `length` starts: the fragment's, or -1. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ------------------------------------------------------------------------------------- comment

/**
 * `\((?:[^()]|\([^()]*\))*\)` (or the same with `[` `]`) at `q` (the opening bracket): the end,
 * or -1. Every unit is forced (an inner opening bracket can only start a group, which has to
 * close before the next bracket), so the scan has no choices: memoized at its outer positions,
 * on the text this one is a fragment of (`comment` isn't greedy, and each match leaves a new
 * fragment).
 */
function datumCommentEnd(text: string, q: number, open: number, close: number): number {
  const [root, offset] = located(text);
  const name = open === OPEN_PAREN ? "scheme-datum-paren" : "scheme-datum-bracket";
  const n = root.length;
  const e = memoized(memo(root, name), q + 1 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === close) return { done: k + 1 };
    if (c !== open) return k + 1;
    // an inner group: no brackets of this kind inside
    let j = k + 1;
    while (j < n) {
      const d = root.charCodeAt(j);
      if (d === close) return j + 1;
      if (d === open) return { done: -1 };
      j++;
    }
    return { done: -1 };
  });
  return inFragment(e, offset, text.length);
}

/**
 * `#\|(?:[^#|]|#(?!\|)|\|(?!#)|#\|(?:[^#|]|#(?!\|)|\|(?!#))*\|#)*\|#` at `q` (a `#|`): the end,
 * or -1. The first `|#` closes it, a `#|` opens a nested comment (closed by the next `|#`), and a
 * `#|` inside a nested one fails it (no unit takes it, and giving units back can't put `|#`
 * next). Forced, so memoized at its outer positions, on the text this one is a fragment of.
 */
function blockCommentEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "scheme-block-comment"), q + 2 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === BAR && at(root, k + 1) === HASH) return { done: k + 2 };
    if (c !== HASH || at(root, k + 1) !== BAR) return k + 1;
    // a nested comment
    for (let j = k + 2; j < n; j++) {
      const d = root.charCodeAt(j);
      if (d === BAR && at(root, j + 1) === HASH) return j + 2;
      if (d === HASH && at(root, j + 1) === BAR) return { done: -1 };
    }
    return { done: -1 };
  });
  return inFragment(e, offset, text.length);
}

/**
 * `;.*|#;\s*(?:\(…\)|\[…\])|#\|…\|#`: the first `;` or `#` where one of them matches. `#;`
 * followed by neither bracket (after its spaces) is no datum comment: its `;` starts a line
 * comment.
 */
const comment: Matcher = (text, from) => {
  let semi = nextOccurrence(text, ";", from);
  let hash = nextOccurrence(text, "#", from);
  while (hash >= 0 && (semi < 0 || hash < semi)) {
    const c = at(text, hash + 1);
    let end = -1;
    if (c === SEMI) {
      const j = skipSpace(text, hash + 2);
      const d = at(text, j);
      if (d === OPEN_PAREN) end = datumCommentEnd(text, j, OPEN_PAREN, CLOSE_PAREN);
      else if (d === OPEN_BRACKET) end = datumCommentEnd(text, j, OPEN_BRACKET, CLOSE_BRACKET);
    } else if (c === BAR) {
      end = blockCommentEnd(text, hash);
    }
    if (end >= 0) return { index: hash, length: end - hash };
    hash = nextOccurrence(text, "#", hash + 1);
  }
  if (semi < 0) return null;
  return { index: semi, length: nextLineEnd(text, semi + 1) - semi };
};

// ------------------------------------------------------------------------------------- strings

/**
 * The scan of `(?:[^"\\]|\\.)*"` from `k`: the end after the closing `"`, or `-(f + 2)` where it
 * fails at `f` (a `\` before a line terminator or at the end, or the end of the text). Forced, so
 * memoized.
 */
function stringScan(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "scheme-string"), k, (j) => {
    if (j >= n) return { done: -(n + 2) };
    const c = text.charCodeAt(j);
    if (c === DQUOTE) return { done: j + 1 };
    if (c !== BACKSLASH) return j + 1;
    const d = at(text, j + 1);
    if (d < 0 || isLineTerminator(d)) return { done: -(j + 2) };
    return j + 2;
  });
}

/**
 * `"(?:[^"\\]|\\.)*"` (greedy). A string that fails at `f` fails for every `"` before `f` too
 * (they are escaped, so their scans join this one's), so the search goes on after `f`.
 */
const string: Matcher = (text, from) => {
  let q = nextOccurrence(text, '"', from);
  while (q >= 0) {
    const r = stringScan(text, q + 1);
    if (r >= 0) return { index: q, length: r - q };
    const f = -r - 2;
    if (f >= text.length) return null;
    q = nextOccurrence(text, '"', f + 1);
  }
  return null;
};

/** `[^()\[\]#'\s]` */
const isSymbolChar = (c: number) => c !== HASH && c !== QUOTE && !isDelimiter(c);

/** `'[^()\[\]#'\s]+` (greedy) */
const symbol: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    let e = q + 1;
    while (e < text.length && isSymbolChar(text.charCodeAt(e))) e++;
    if (e > q + 1) return { index: q, length: e - q };
  }
  return null;
};

// ---------------------------------------------------------------------------------------- char

/** `\w`, or false outside the text */
const isAsciiWord = (c: number) => c >= 0 && isWord(c);
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-fA-F\d]` */
const isHexDigit = (c: number) =>
  isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
/** `\b` after a word character at `i - 1`: no word character at `i`. */
const wordEndsAt = (text: string, i: number) => !isAsciiWord(at(text, i));

/**
 * `#\\(?:[ux][a-fA-F\d]+\b|[-a-zA-Z]+\b|[\uD800-\uDBFF][\uDC00-\uDFFF]|\S)` at `q` (a `#\`): the
 * end, or -1. The hex digits are word characters, so only the whole run can end at `\b`; a run of
 * letters and `-` gives characters back until a `\b` (`#\a-b1` is `#\a-`).
 */
function charEnd(text: string, q: number): number {
  const s = q + 2;
  const c = at(text, s);
  if (c < 0) return -1;
  if (c === 0x75 || c === 0x78) {
    let e = s + 1;
    while (e < text.length && isHexDigit(text.charCodeAt(e))) e++;
    if (e > s + 1 && wordEndsAt(text, e)) return e;
  }
  if (isLetter(c) || c === MINUS) {
    let e = s + 1;
    while (e < text.length) {
      const d = text.charCodeAt(e);
      if (!isLetter(d) && d !== MINUS) break;
      e++;
    }
    for (; e > s; e--) {
      const before = isAsciiWord(text.charCodeAt(e - 1));
      if (before !== isAsciiWord(at(text, e))) return e;
    }
  }
  if (c >= 0xd800 && c <= 0xdbff) {
    const d = at(text, s + 1);
    if (d >= 0xdc00 && d <= 0xdfff) return s + 2;
  }
  return isSpace(c) ? -1 : s + 1;
}

/** `char` (greedy) */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#\\", from); q >= 0; q = nextOccurrence(text, "#\\", q + 1)) {
    const e = charEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

// ----------------------------------------------------------------- after an opening bracket

/**
 * The scan of `(?:[^\\|]|\\.)*\|` from `k` (after a `|`): the end after the closing `|`, or -1
 * (a `\` before a line terminator or at the end, or the end of the text). Forced: the first `|`
 * not taken by a `\` closes it. Memoized, on the text this one is a fragment of.
 */
function barEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "scheme-bar"), k + offset, (j) => {
    if (j >= n) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === BAR) return { done: j + 1 };
    if (c !== BACKSLASH) return j + 1;
    const d = at(root, j + 1);
    if (d < 0 || isLineTerminator(d)) return { done: -1 };
    return j + 2;
  });
  return inFragment(e, offset, text.length);
}

/**
 * `[^|()\[\]'\s]+|\|(?:[^\\|]|\\.)*\|` at `i`: a name or a `|`-quoted one, the end or -1. Their
 * first characters differ, and both are taken whole (nothing follows them in the lambda
 * parameter's pattern; in function's, a character given back would leave a name character or
 * the quoted name's units before the lookahead).
 */
function nameOrQuotedEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === BAR) return barEnd(text, i + 1);
  if (c < 0 || !isNameChar(c)) return -1;
  return nameEnd(text, i + 1);
}

/** Whether an opening bracket at `q` has Prism's lookbehind `(?:^|[^'`#])` at `from` or later. */
function openingAt(text: string, q: number, from: number): boolean {
  if (q === 0) return from === 0;
  if (q - 1 < from) return false;
  const b = text.charCodeAt(q - 1);
  return b !== QUOTE && b !== BACKTICK && b !== HASH;
}

/**
 * Prism's `((?:^|[^'`#])[(\[])core`: `core(text, q + 1)` after an opening bracket at `q` that is
 * at the start of the text (when `from` is 0) or after a character other than `'`, `` ` `` and
 * `#` at `from` or later, and is followed by a character `first` accepts. `core` returns
 * `[index, end]` of the token, or undefined. Brackets in ascending order give the regex's starts
 * in ascending order (at 0, `^` before the character). Both brackets by lookup: the fragment
 * left after a match is searched again, and the next `[` (or `(`) may be far or nowhere.
 */
function afterOpening(
  first: (c: number) => boolean,
  core: (text: string, i: number) => readonly [number, number] | undefined,
): Matcher {
  return (text, from) => {
    let paren = nextOccurrence(text, "(", from);
    let bracket = nextOccurrence(text, "[", from);
    while (paren >= 0 || bracket >= 0) {
      let q: number;
      if (bracket < 0 || (paren >= 0 && paren < bracket)) {
        q = paren;
        paren = nextOccurrence(text, "(", q + 1);
      } else {
        q = bracket;
        bracket = nextOccurrence(text, "[", q + 1);
      }
      if (q + 1 >= text.length || !first(text.charCodeAt(q + 1)) || !openingAt(text, q, from))
        continue;
      const m = core(text, q + 1);
      if (m) return { index: m[0], length: m[1] - m[0] };
    }
    return null;
  };
}

/**
 * Prism's `((?:^|[^'`#])[(\[]lambda\s+)core`: `core(text, j)` after the spaces at `j`. Each
 * `lambda` after an opening bracket, in ascending order (as {@link afterOpening}).
 */
function afterLambda(
  core: (text: string, j: number) => readonly [number, number] | undefined,
): Matcher {
  return (text, from) => {
    for (let l = text.indexOf("lambda", from); l >= 0; l = text.indexOf("lambda", l + 1)) {
      const q = l - 1;
      if (q < 0) continue;
      const c = text.charCodeAt(q);
      if ((c !== OPEN_PAREN && c !== OPEN_BRACKET) || !openingAt(text, q, from)) continue;
      const j = skipSpace(text, l + 6);
      if (j === l + 6) continue;
      const m = core(text, j);
      if (m) return { index: m[0], length: m[1] - m[0] };
    }
    return null;
  };
}

/**
 * `lambda-parameter[0]`: `((?:^|[^'`#])[(\[]lambda\s+)(?:[^|()\[\]'\s]+|\|(?:[^\\|]|\\.)*\|)`.
 * `\s+` takes every space (the parameter can't start with one).
 */
const lambdaParameter = afterLambda((text, j) => {
  const e = nameOrQuotedEnd(text, j);
  return e < 0 ? undefined : [j, e];
});

/** `[^()\[\]']` */
const isParameterListChar = (c: number) => c !== QUOTE && !isBracket(c);

/**
 * `lambda-parameter[1]`: `((?:^|[^'`#])[(\[]lambda\s+[(\[])[^()\[\]']+`. The parameters may
 * hold spaces and line breaks.
 */
const lambdaParameters = afterLambda((text, j) => {
  const c = at(text, j);
  if (c !== OPEN_PAREN && c !== OPEN_BRACKET) return undefined;
  let e = j + 1;
  while (e < text.length && isParameterListChar(text.charCodeAt(e))) e++;
  return e > j + 1 ? [j + 1, e] : undefined;
});

/**
 * `(?:a|b|…)(?=[()\[\]\s]|$)` after an opening bracket, for words that hold no delimiter: at most
 * one of them is followed by the lookahead, the one that runs up to the next delimiter or the end.
 */
function oneOfWords(list: readonly string[]) {
  const set = new Set(list);
  const max = Math.max(...list.map((w) => w.length));
  const firsts = new Set(list.map((w) => w.charCodeAt(0)));
  return afterOpening(
    (c) => firsts.has(c),
    (text, i) => {
      const limit = Math.min(text.length, i + max + 1);
      let e = i;
      while (e < limit && !isDelimiter(text.charCodeAt(e))) e++;
      return e > i && closes(text, e) && set.has(text.slice(i, e)) ? [i, e] : undefined;
    },
  );
}

const keyword = oneOfWords(KEYWORDS);
const builtin = oneOfWords(BUILTINS);
/** `[-+*%/]|[<>]=?|=>?` */
const operator = oneOfWords(["-", "+", "*", "%", "/", "<=", "<", ">=", ">", "=>", "="]);

/**
 * `function`: `((?:^|[^'`#])[(\[])(?:[^|()\[\]'\s]+|\|(?:[^\\|]|\\.)*\|)(?=[()\[\]\s]|$)`. A
 * name followed by `|` or `'` is none (giving characters back leaves a name character next).
 */
const fn = afterOpening(
  (c) => c === BAR || isNameChar(c),
  (text, i) => {
    const e = nameOrQuotedEnd(text, i);
    return e >= 0 && closes(text, e) ? [i, e] : undefined;
  },
);

// ------------------------------------------------------------------------- after a delimiter

/**
 * Prism's `(^|[()\[\]\s])core(?=[()\[\]\s]|$)` for a `core` that holds no delimiter: the word
 * from a delimiter at `from` or later (or from the start of the text, when `from` is 0) to the
 * next delimiter or the end, when `isWord(text, start, end)`.
 */
function delimitedWord(isWord: (text: string, s: number, e: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let p = from === 0 ? -1 : from; p < n; p++) {
      if (p >= 0 && !isDelimiter(text.charCodeAt(p))) continue;
      const s = p + 1;
      let e = s;
      while (e < n && !isDelimiter(text.charCodeAt(e))) e++;
      if (e > s && isWord(text, s, e)) return { index: s, length: e - s };
      // the word's characters are no delimiters: go on at the one that ends it
      if (e > s) p = e - 1;
    }
    return null;
  };
}

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters). */
const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
/** `[0-9a-f]` (i flag) */
const isHexI = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

function hexEnd(text: string, i: number): number {
  while (i < text.length && isHexI(text.charCodeAt(i))) i++;
  return i;
}

/** `#` followed by one of `letters` (lower case) at `i` (i flag). */
const prefixAt = (text: string, i: number, letters: string) =>
  at(text, i) === HASH && letters.includes(String.fromCharCode(lower(at(text, i + 1))));

/** `(?:inf|nan)\.0` at `i` (i flag): the end, or -1. */
function infNanEnd(text: string, i: number): number {
  const a = lower(at(text, i));
  const b = lower(at(text, i + 1));
  const c = lower(at(text, i + 2));
  const word = (a === 0x69 && b === 0x6e && c === 0x66) || (a === 0x6e && b === 0x61 && c === 0x6e);
  return word && at(text, i + 3) === DOT && at(text, i + 4) === 0x30 ? i + 5 : -1;
}

/** `[esfdl][+-]?\d+` or nothing at `m` (i flag): the end, or -1 (a letter without digits). */
function exponentEnd(text: string, m: number): number {
  const c = lower(at(text, m));
  if (c !== 0x65 && c !== 0x73 && c !== 0x66 && c !== 0x64 && c !== 0x6c) return m;
  let j = m + 1;
  const s = at(text, j);
  if (s === PLUS || s === MINUS) j++;
  return isDigit(at(text, j)) ? digitsEnd(text, j) : -1;
}

// The number's parts return the end of the only way they can be part of a whole number (or -1):
// none of the characters that can follow a part (`/`, `.`, an exponent letter, `@`, a sign, `i`,
// a delimiter) can continue the runs before it, so every run is taken whole, and an optional
// part whose first character is there must be taken.

/** `<ureal dec>`: `\d+(?:\/\d+)|(?:\d+(?:\.\d*)?|\.\d+)(?:[esfdl][+-]?\d+)?` */
function urealDec(text: string, i: number): number {
  const c = at(text, i);
  if (isDigit(c)) {
    const d = digitsEnd(text, i + 1);
    const sep = at(text, d);
    if (sep === SLASH) return isDigit(at(text, d + 1)) ? digitsEnd(text, d + 1) : -1;
    return exponentEnd(text, sep === DOT ? digitsEnd(text, d + 1) : d);
  }
  if (c === DOT && isDigit(at(text, i + 1))) return exponentEnd(text, digitsEnd(text, i + 1));
  return -1;
}

/** `<ureal box>`: `[0-9a-f]+(?:\/[0-9a-f]+)?` */
function urealBox(text: string, i: number): number {
  if (!isHexI(at(text, i))) return -1;
  const d = hexEnd(text, i + 1);
  if (at(text, d) !== SLASH) return d;
  return isHexI(at(text, d + 1)) ? hexEnd(text, d + 1) : -1;
}

type Ureal = (text: string, i: number) => number;

const isSign = (c: number) => c === PLUS || c === MINUS;

/** `<real>`: `[+-]?<ureal>|[+-](?:inf|nan)\.0` */
function realEnd(text: string, i: number, ureal: Ureal): number {
  if (!isSign(at(text, i))) return ureal(text, i);
  const u = ureal(text, i + 1);
  return u >= 0 ? u : infNanEnd(text, i + 1);
}

/** `<imaginary>`: `[+-](?:<ureal>|(?:inf|nan)\.0)?i` from `i` to exactly `e` (i flag). */
function isImaginary(text: string, i: number, e: number, ureal: Ureal): boolean {
  if (!isSign(at(text, i))) return false;
  const isI = (k: number) => k >= 0 && k + 1 === e && lower(at(text, k)) === 0x69;
  return isI(ureal(text, i + 1)) || isI(infNanEnd(text, i + 1)) || isI(i + 1);
}

/** `<complex>`: `<real>(?:@<real>|<imaginary>)?|<imaginary>` from `i` to exactly `e`. */
function isComplex(text: string, i: number, e: number, ureal: Ureal): boolean {
  const r = realEnd(text, i, ureal);
  if (r >= 0) {
    if (r === e) return true;
    if (at(text, r) === AT && realEnd(text, r + 1, ureal) === e) return true;
    if (isImaginary(text, r, e, ureal)) return true;
  }
  return isImaginary(text, i, e, ureal);
}

/**
 * `<num dec>|<num box>` (i flag) from `s` to exactly `e`: `(?:#d(?:#[ei])?|#[ei](?:#d)?)?<complex
 * dec>`, `#[box](?:#[ei])?` alone, or `(?:#[ei])?#[box]<complex box>`.
 */
function isNumber(text: string, s: number, e: number): boolean {
  const c = text.charCodeAt(s);
  if (!isDigit(c) && c !== DOT && c !== HASH && !isSign(c)) return false;
  // decimal: a complex number can't start with `#`, so the prefix is all the `#`s
  let i = s;
  if (prefixAt(text, i, "d")) {
    i += 2;
    if (prefixAt(text, i, "ei")) i += 2;
  } else if (prefixAt(text, i, "ei")) {
    i += 2;
    if (prefixAt(text, i, "d")) i += 2;
  }
  if (isComplex(text, i, e, urealDec)) return true;
  // binary, octal, hexadecimal
  let j = s;
  if (prefixAt(text, j, "ei")) j += 2;
  if (!prefixAt(text, j, "box")) return false;
  j += 2;
  // `#[box](?:#[ei])?` alone
  if (j === s + 2 && (e === j || (e === j + 2 && prefixAt(text, j, "ei")))) return true;
  return isComplex(text, j, e, urealBox);
}

const number = delimitedWord(isNumber);

/**
 * `(^|[()\[\]\s])#(?:[ft]|false|true)(?=[()\[\]\s]|$)`: a `#` after a delimiter at `from` or
 * later (or at the start, when `from` is 0) and the word up to the next delimiter is a boolean.
 */
const BOOLEANS = new Set(["#t", "#f", "#true", "#false"]);
const boolean: Matcher = (text, from) => {
  for (let s = text.indexOf("#", from); s >= 0; s = text.indexOf("#", s + 1)) {
    if (s === 0 ? from !== 0 : s - 1 < from || !isDelimiter(text.charCodeAt(s - 1))) continue;
    let e = s + 1;
    while (e < text.length && e <= s + 6 && !isDelimiter(text.charCodeAt(e))) e++;
    if (closes(text, e) && BOOLEANS.has(text.slice(s, e))) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `identifier` (greedy): `(^|[()\[\]\s])\|(?:[^\\|]|\\.)*\|(?=[()\[\]\s]|$)`. A `|` inside a
 * failed scan is escaped (after a `\`, no delimiter), so no start is inside one.
 */
const identifier: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "|", from); q >= 0; q = nextOccurrence(text, "|", q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || !isDelimiter(text.charCodeAt(q - 1))) continue;
    const e = barEnd(text, q + 1);
    if (e >= 0 && closes(text, e)) return { index: q, length: e - q };
  }
  return null;
};

/** Scheme's matchers, by token type (Racket's grammar extends Scheme's). */
export const schemeMatchers = {
  comment,
  string,
  symbol,
  char,
  lambdaParameter,
  lambdaParameters,
  keyword,
  builtin,
  operator,
  number,
  boolean,
  function: fn,
  identifier,
  punctuation: oneOf("()[]'"),
};

export const scheme: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  symbol: { match: symbol, greedy: true },
  char: { match: char, greedy: true },
  "lambda-parameter": [{ match: lambdaParameter }, { match: lambdaParameters }],
  keyword: { match: keyword },
  builtin: { match: builtin },
  operator: { match: operator },
  number: { match: number },
  boolean: { match: boolean },
  function: { match: fn },
  identifier: { match: identifier, greedy: true },
  punctuation: { match: schemeMatchers.punctuation },
};

export const definition: LanguageDefinition = { prism: "scheme", grammar: scheme };
