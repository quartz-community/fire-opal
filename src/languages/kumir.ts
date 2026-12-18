// KuMir as Obsidian has it: prism-kumir.js (no other component changes it, no hook). Token types
// in Obsidian's order. Every word pattern is `(^|[N])core(?=[N]|$)` with N the characters that
// can't be part of an identifier (`nonId`): whitespace, controls, ASCII punctuation except `!`,
// `@` and `_`. Everything else (letters, digits, `_`, `!`, `@`, DEL, any other non-space
// character) is an identifier character: Cyrillic words are delimited by N, not by `\b`.
import { isDigit, isSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/**
 * `[\s\x00-\x1f\x22-\x2f\x3a-\x3f\x5b-\x5e\x60\x7b-\x7e]`, by UTF-16 code unit: 1 for N.
 * Filled from the ASCII part and `\s`'s few characters above it (not by testing every code unit:
 * that cost every process importing the package a few milliseconds).
 */
const NON_ID = new Uint8Array(0x10000);
for (let c = 0; c < 0x80; c++) {
  NON_ID[c] =
    isSpace(c) ||
    c <= 0x1f ||
    (c >= 0x22 && c <= 0x2f) ||
    (c >= 0x3a && c <= 0x3f) ||
    (c >= 0x5b && c <= 0x5e) ||
    c === 0x60 ||
    (c >= 0x7b && c <= 0x7e)
      ? 1
      : 0;
}
for (const c of [0xa0, 0x1680, 0x2028, 0x2029, 0x202f, 0x205f, 0x3000, 0xfeff]) NON_ID[c] = 1;
NON_ID.fill(1, 0x2000, 0x200b);

function isNonId(c: number): boolean {
  return NON_ID[c] === 1;
}

/** `(?=[N]|$)` at `i`. */
function endsWord(text: string, i: number): boolean {
  return i >= text.length || NON_ID[text.charCodeAt(i)] === 1;
}

/**
 * `(^|[N])core(?=[N]|$)`: `core(text, p)` gives the end of the core's first match at `p` (in the
 * regex's order) that the lookahead accepts, or -1. Only characters `first` accepts can start the
 * core. Starts are tried in order: `p` with N before it (or the text's start, from 0).
 */
function word(first: (c: number) => boolean, core: (text: string, p: number) => number): Matcher {
  // built on first use: a table per matcher, testing every code unit, is too much for import
  let starts: Uint8Array | undefined;
  return (text, from) => {
    if (!starts) {
      starts = new Uint8Array(0x10000);
      for (let c = 0; c < 0x10000; c++) starts[c] = first(c) ? 1 : 0;
    }
    const n = text.length;
    // a core at `from + 1` has its lookbehind character at `from`; at 0 it has `^`
    for (let p = from === 0 ? 0 : from + 1; p < n; p++) {
      if (starts[text.charCodeAt(p)] === 0) continue;
      if (p !== 0 && NON_ID[text.charCodeAt(p - 1)] === 0) continue;
      const e = core(text, p);
      if (e >= 0) return { index: p, length: e - p };
    }
    return null;
  };
}

/**
 * One alternative of a word list: `w`, then optionally `tail` after `\x20*` (`spaces: "*"`),
 * after `(?:\x20+|_)` (`spaces: "+_"`) or directly (`spaces: ""`).
 */
interface Alternative {
  w: string;
  tail?: { spaces: "" | "*" | "+_"; word: string };
}

/** `(^|[N])(?:alternatives)(?=[N]|$)`: the first alternative (and with its tail first) that ends a word. */
function words(alternatives: Alternative[]): Matcher {
  const byFirst = new Map<number, Alternative[]>();
  for (const a of alternatives) {
    const c = a.w.charCodeAt(0);
    byFirst.set(c, [...(byFirst.get(c) ?? []), a]);
  }
  return word(
    (c) => byFirst.has(c),
    (text, p) => {
      for (const a of byFirst.get(text.charCodeAt(p))!) {
        if (!text.startsWith(a.w, p)) continue;
        const q = p + a.w.length;
        if (a.tail) {
          // the spaces: all of them (fewer leave a space where the tail's first letter has to be)
          let k = q;
          if (a.tail.spaces !== "") while (k < text.length && text.charCodeAt(k) === 0x20) k++;
          if (a.tail.spaces === "+_" && k === q) k = text.charCodeAt(q) === 0x5f ? q + 1 : -1;
          if (k >= 0 && text.startsWith(a.tail.word, k) && endsWord(text, k + a.tail.word.length))
            return k + a.tail.word.length;
        }
        if (endsWord(text, q)) return q;
      }
      return -1;
    },
  );
}

const plain = (...ws: string[]): Alternative[] => ws.map((w) => ({ w }));

/** `\|.*` */
const comment: Matcher = (text, from) => {
  const i = nextOccurrence(text, "|", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 1) - i };
};

/** `#.*` */
const prolog: Matcher = (text, from) => {
  const i = nextOccurrence(text, "#", from);
  return i < 0 ? null : { index: i, length: nextLineEnd(text, i + 1) - i };
};

/** The next `\n` or `\r` at or after `from`, or the text's length. */
function nextBreak(text: string, from: number): number {
  const lf = nextOccurrence(text, "\n", from);
  const cr = nextOccurrence(text, "\r", from);
  return Math.min(lf < 0 ? text.length : lf, cr < 0 ? text.length : cr);
}

/** `"[^\n\r"]*"|'[^\n\r']*'`: the first quote with another of its kind before a line break. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = sq < 0 || (dq >= 0 && dq < sq);
    const s = double ? dq : sq;
    const close = nextOccurrence(text, double ? '"' : "'", s + 1);
    if (close >= 0 && close < nextBreak(text, s + 1)) return { index: s, length: close + 1 - s };
    // no string from this quote: the next quote of its kind is the next start of its kind
    if (double) dq = close;
    else sq = close;
  }
  return null;
};

const boolean = words(plain("да", "нет"));
const operatorWord = words(plain("и", "или", "не"));
const systemVariable = words(plain("знач"));
const typeBuiltin = words(
  ["вещ", "лит", "лог", "сим", "цел"].map((w) => ({ w, tail: { spaces: "*", word: "таб" } })),
);
const typeImportant = words(plain("компл", "сканкод", "файл", "цвет"));

const keyword = words([
  ...plain("алг"),
  { w: "арг", tail: { spaces: "*", word: "рез" } },
  ...plain("ввод", "ВКЛЮЧИТЬ", "все", "всё", "выбор", "вывод", "выход", "дано", "для", "до"),
  ...plain("дс", "если", "иначе", "исп", "использовать"),
  { w: "кон", tail: { spaces: "+_", word: "исп" } },
  { w: "кц", tail: { spaces: "+_", word: "при" } },
  ...plain("надо", "нач", "нс", "нц", "от", "пауза", "пока", "при"),
  { w: "раз", tail: { spaces: "", word: "а" } },
  ...plain("рез", "стоп", "таб", "то", "утв", "шаг"),
]);

/**
 * `[^\d N][^N]*(?:\x20+[^N]+)*`: identifier runs joined by plain spaces. Nothing after the first
 * character can fail (each run ends at N or the end, where the lookahead holds), so it takes
 * every run that spaces lead to.
 */
const name = word(
  (c) => !isNonId(c) && !isDigit(c),
  (text, p) => {
    const n = text.length;
    let e = p + 1;
    for (;;) {
      while (e < n && NON_ID[text.charCodeAt(e)] === 0) e++;
      let k = e;
      while (k < n && text.charCodeAt(k) === 0x20) k++;
      if (k === e || k >= n || NON_ID[text.charCodeAt(k)] === 1) return e;
      e = k;
    }
  },
);

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e[+-]?\d+)?` (i flag) at `i`: its end, or -1 without one. */
function exponentEnd(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let k = i + 1;
  const s = text.charCodeAt(k);
  if (s === 0x2b || s === 0x2d) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : -1;
}

/** `(?:e[+-]?\d+)?(?=[N]|$)` after `i`: with the exponent, else without it; -1 if neither. */
function withExponent(text: string, i: number): number {
  const e = exponentEnd(text, i);
  if (e >= 0 && endsWord(text, e)) return e;
  return endsWord(text, i) ? i : -1;
}

/**
 * `\B\$[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (i flag). Before the start is N or
 * the start of the text, never a word character, so `\b` before a digit and `\B` before `$` and
 * `.` hold. Digit runs never give back (a digit after them is no N); `\d+(\.\d*)?` backs off to
 * the digits before the `.`, which is N.
 */
const number = word(
  (c) => c === 0x24 || c === 0x2e || isDigit(c),
  (text, p) => {
    const c = text.charCodeAt(p);
    if (c === 0x24) {
      let e = p + 1;
      while (e < text.length && isHex(text.charCodeAt(e))) e++;
      // `\b` after the hex digits: the next character is no word character (N is none)
      return e > p + 1 && endsWord(text, e) ? e : -1;
    }
    if (c === 0x2e)
      return isDigit(text.charCodeAt(p + 1)) ? withExponent(text, digitsEnd(text, p + 2)) : -1;
    const a = digitsEnd(text, p + 1);
    if (text.charCodeAt(a) === 0x2e) {
      const e = withExponent(text, digitsEnd(text, a + 1));
      if (e >= 0) return e;
    }
    return withExponent(text, a);
  },
);

/** `:=|[(),:;\[\]]` */
const punctuation: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3a) return { index: i, length: text.charCodeAt(i + 1) === 0x3d ? 2 : 1 };
    if (c === 0x28 || c === 0x29 || c === 0x2c || c === 0x3b || c === 0x5b || c === 0x5d)
      return { index: i, length: 1 };
  }
  return null;
};

/** `\*\*?|<[=>]?|>=?|[-+/=]` */
const operatorChar: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    const d = text.charCodeAt(i + 1);
    if (c === 0x2a) return { index: i, length: d === 0x2a ? 2 : 1 };
    if (c === 0x3c) return { index: i, length: d === 0x3d || d === 0x3e ? 2 : 1 };
    if (c === 0x3e) return { index: i, length: d === 0x3d ? 2 : 1 };
    if (c === 0x2d || c === 0x2b || c === 0x2f || c === 0x3d) return { index: i, length: 1 };
  }
  return null;
};

export const kumir: Grammar = {
  comment: { match: comment },
  prolog: { match: prolog, greedy: true },
  string: { match: string, greedy: true },
  boolean: { match: boolean },
  "operator-word": { match: operatorWord, alias: "keyword" },
  "system-variable": { match: systemVariable, alias: "keyword" },
  type: [
    { match: typeBuiltin, alias: "builtin" },
    { match: typeImportant, alias: "important" },
  ],
  keyword: { match: keyword },
  name: { match: name },
  number: { match: number },
  punctuation: { match: punctuation },
  "operator-char": { match: operatorChar, alias: "operator" },
};

export const definition: LanguageDefinition = { prism: "kumir", grammar: kumir };
