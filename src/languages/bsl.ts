// BSL (1C:Enterprise, OneScript) as Obsidian has it: prism-bsl.js (no other component changes it;
// nothing after-tokenize). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isLineStart, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;

/**
 * The `i` flag without `u`: two characters match each other when their canonical forms are equal,
 * a character's canonical form being its upper case when that is one code unit and doesn't take
 * a non-ASCII character into ASCII (ECMAScript's Canonicalize). So Cyrillic folds (`д` and `Д`),
 * and so do the old Cyrillic variants U+1C80–U+1C88 (`ᲀ` is `В`), while `ſ` is no `s`.
 * Computed on demand, per code unit.
 */
const CANONICAL = new Int32Array(0x10000).fill(-1);
function canonical(c: number): number {
  let v = CANONICAL[c]!;
  if (v < 0) {
    if (c < 0x80) v = c >= 0x61 && c <= 0x7a ? c - 0x20 : c;
    else {
      const u = String.fromCharCode(c).toUpperCase();
      const d = u.length === 1 ? u.charCodeAt(0) : c;
      v = d < 0x80 ? c : d;
    }
    CANONICAL[c] = v;
  }
  return v;
}

/**
 * `[\wЀ-҄҇-ԯᴫᵸⷠ-ⷿꙀ-ꚟ︮︯]` with the `i`
 * flag: a character whose canonical form is one of the members' (so U+1C80–U+1C88 belong too).
 */
const WORD_CANONICALS = new Set<number>();
for (const [lo, hi] of [
  [0x30, 0x39],
  [0x41, 0x5a],
  [0x5f, 0x5f],
  [0x61, 0x7a],
  [0x400, 0x484],
  [0x487, 0x52f],
  [0x1d2b, 0x1d2b],
  [0x1d78, 0x1d78],
  [0x2de0, 0x2dff],
  [0xa640, 0xa69f],
  [0xfe2e, 0xfe2f],
] as const) {
  for (let c = lo; c <= hi; c++) WORD_CANONICALS.add(canonical(c));
}
const isLetterlike = (c: number): boolean =>
  c < 0x80 ? isWord(c) : WORD_CANONICALS.has(canonical(c));

/**
 * `(^|[^W])(?:w1|w2|…)(?![W])` (`i` flag, lookbehind): W being the letter-like class above. The
 * lookahead is outside the alternation, so a word that fails it gives way to a later one
 * (`иначеесли` after `иначе`): the first word, in the regex's order, that is followed by no
 * letter-like character. Every word starts with a Cyrillic letter, which no ASCII character
 * matches.
 */
function cyrillicWords(list: readonly string[]): Matcher {
  const byFirst = new Map<number, number[][]>();
  for (const w of list) {
    const units = [...w].map((ch) => canonical(ch.charCodeAt(0)));
    const first = units[0]!;
    byFirst.set(first, [...(byFirst.get(first) ?? []), units]);
  }
  return (text, from) => {
    const n = text.length;
    // a token at `s` needs `^` (s = 0) or a lookbehind character at s - 1 >= from
    for (let s = from === 0 ? 0 : from + 1; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c < 0x80) continue;
      const candidates = byFirst.get(canonical(c));
      if (!candidates) continue;
      if (s > 0 && isLetterlike(text.charCodeAt(s - 1))) continue;
      for (const w of candidates) {
        if (s + w.length > n) continue;
        let k = 1;
        while (k < w.length && canonical(text.charCodeAt(s + k)) === w[k]) k++;
        if (k < w.length) continue;
        const e = s + w.length;
        if (e < n && isLetterlike(text.charCodeAt(e))) continue;
        return { index: s, length: w.length };
      }
    }
    return null;
  };
}

/** An ASCII letter in upper case (`i` without `u` folds only ASCII letters onto ASCII ones). */
const upper = (c: number) => (c >= 0x61 && c <= 0x7a ? c - 0x20 : c);

/**
 * `\b(?:w1|w2|…)\b` (`i` flag): the first word, in the regex's order, followed by a `\b`
 * (`elseif` after `else`). `\b` is ASCII `\w` only.
 */
function asciiWords(list: readonly string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[upper(w.charCodeAt(0))] ??= []).push(w.toUpperCase());
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = byFirst[upper(c)];
      if (candidates && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
        for (const w of candidates) {
          if (i + w.length > n) continue;
          let k = 1;
          while (k < w.length && upper(text.charCodeAt(i + k)) === w.charCodeAt(k)) k++;
          if (k === w.length && isBoundary(text, i + w.length))
            return { index: i, length: w.length };
        }
      }
      // past the word: no other start in it
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** `\/\/.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "//", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 2) - q };
};

/** The end of a scan memoized on the text `text` is part of, mapped back (past `text`: -1). */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `"(?:[^"]|"")*"(?!")` at `q` (a `"`): the end, or -1. A `"` in the body is either doubled (the
 * loop takes both) or closes the string; giving units back never helps (a `"` it puts next is
 * followed by another `"`, or isn't there), so the first single `"` closes, and without one
 * there is no match. Memoized: where the body from a position ends doesn't depend on where the
 * string started.
 */
function doubleQuotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "bsl-string"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    if (root.charCodeAt(k) !== QUOTE) return k + 1;
    return at(root, k + 1) === QUOTE ? k + 2 : { done: k + 1 };
  });
  return inFragment(e, offset, text.length);
}

/** `string[0]` (greedy): the first `"` that starts a closed string. */
const doubleQuoted: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = doubleQuotedEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/**
 * `'(?:[^'\r\n\\]|\\.)*'` at `q` (a `'`): the end, or -1. CR and LF fail it (U+2028 and U+2029 are
 * allowed in the body), and so does a backslash before a line terminator (U+2028 too: `.`) or
 * the end. Memoized on the text this one is a fragment of.
 */
function dateEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "bsl-date"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === APOSTROPHE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
  return inFragment(e, offset, text.length);
}

/** `string[1]`: the first `'` that starts a closed date. */
const date: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const end = dateEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

/** `(?:\d+(?:\.\d*)?|\.\d+)(?:E[+-]?\d+)?` (`i` flag) at `i`: the end, or -1. */
function numberEnd(text: string, i: number): number {
  let e = i;
  if (isDigit(at(text, e))) {
    while (isDigit(at(text, e))) e++;
    if (at(text, e) === 0x2e) {
      e++;
      while (isDigit(at(text, e))) e++;
    }
  } else if (at(text, e) === 0x2e && isDigit(at(text, e + 1))) {
    e += 2;
    while (isDigit(at(text, e))) e++;
  } else return -1;
  if (upper(at(text, e)) === 0x45) {
    let k = e + 1;
    const s = at(text, k);
    if (s === 0x2b || s === 0x2d) k++;
    if (isDigit(at(text, k))) {
      while (isDigit(at(text, k))) k++;
      e = k;
    }
  }
  return e;
}

/** `(^(?=\d)|[^W])` + a number (lookbehind), by the lookbehind's start in order. */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (i === 0 && isDigit(c)) return { index: 0, length: numberEnd(text, 0) };
    if (isLetterlike(c)) continue;
    const end = numberEnd(text, i + 1);
    if (end >= 0) return { index: i + 1, length: end - i - 1 };
  }
  return null;
};

/** `[<>+\-*\/]=?|[%=]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3c || c === 0x3e || c === 0x2b || c === 0x2d || c === 0x2a || c === 0x2f)
      return { index: i, length: at(text, i + 1) === 0x3d ? 2 : 1 };
    if (c === 0x25 || c === 0x3d) return { index: i, length: 1 };
  }
  return null;
};

/** `\(\.|\.\)|[()\[\]:;,.]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x28) return { index: i, length: at(text, i + 1) === 0x2e ? 2 : 1 };
    if (c === 0x2e) return { index: i, length: at(text, i + 1) === 0x29 ? 2 : 1 };
    if (c === 0x29 || c === 0x5b || c === 0x5d || c === 0x3a || c === 0x3b || c === 0x2c)
      return { index: i, length: 1 };
  }
  return null;
};

/**
 * `^([ \t]*)X.*` (`m` flag, lookbehind, greedy): an `X` with only spaces and tabs before it on its
 * line. The line's start (where the match starts) must be at `from` or later.
 */
function directive(x: string): Matcher {
  return (text, from) => {
    for (let q = nextOccurrence(text, x, from); q >= 0; q = nextOccurrence(text, x, q + 1)) {
      let l = q;
      while (l > from) {
        const c = text.charCodeAt(l - 1);
        if (c !== 0x20 && c !== 0x09) break;
        l--;
      }
      if (isLineStart(text, l)) return { index: q, length: nextLineEnd(text, q + 1) - q };
    }
    return null;
  };
}

export const bsl: Grammar = {
  comment: { match: comment },
  string: [{ match: doubleQuoted, greedy: true }, { match: date }],
  keyword: [
    {
      match: cyrillicWords([
        "пока",
        "для",
        "новый",
        "прервать",
        "попытка",
        "исключение",
        "вызватьисключение",
        "иначе",
        "конецпопытки",
        "неопределено",
        "функция",
        "перем",
        "возврат",
        "конецфункции",
        "если",
        "иначеесли",
        "процедура",
        "конецпроцедуры",
        "тогда",
        "знач",
        "экспорт",
        "конецесли",
        "из",
        "каждого",
        "истина",
        "ложь",
        "по",
        "цикл",
        "конеццикла",
        "выполнить",
      ]),
    },
    {
      match: asciiWords([
        "break",
        "do",
        "each",
        "else",
        "elseif",
        "enddo",
        "endfunction",
        "endif",
        "endprocedure",
        "endtry",
        "except",
        "execute",
        "export",
        "false",
        "for",
        "function",
        "if",
        "in",
        "new",
        "null",
        "procedure",
        "raise",
        "return",
        "then",
        "to",
        "true",
        "try",
        "undefined",
        "val",
        "var",
        "while",
      ]),
    },
  ],
  number: { match: number },
  operator: [
    { match: operator },
    { match: cyrillicWords(["и", "или", "не"]) },
    { match: asciiWords(["and", "not", "or"]) },
  ],
  punctuation: { match: punctuation },
  directive: [
    { match: directive("&"), greedy: true, alias: "important" },
    { match: directive("#"), greedy: true, alias: "important" },
  ],
};

export const definition: LanguageDefinition = { prism: "bsl", grammar: bsl };
