// ABNF as Obsidian has it: prism-abnf.js (no other component changes it, no hook). Token types in
// Obsidian's order. Only `string` is greedy.
import { at, isDigit, isLineStart, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { afterStartOr, oneOf } from "../core/match";
import { nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[a-z]` (no `i` flag) */
const isLowerLetter = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[a-z]` (i flag) */
const isLetter = (c: number) => isLowerLetter(lower(c));
/** `[\w-]` */
const isNamePart = (c: number) => isWord(c) || c === 0x2d;
/** `[01]` */
const isBit = (c: number) => c === 0x30 || c === 0x31;
/** `[A-F\d]` (i flag) */
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of the run of `ok` characters at `i`. */
function run(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `;.*` */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, ";", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

/**
 * `(?:%[is])?"[^"\n\r]*"` (greedy, no `i` flag): a quote closed before a `\n` or `\r` (U+2028
 * and U+2029 don't end it), with a `%i` or `%s` before it when that lies at `from` or later.
 */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0;) {
    const close = nextOccurrence(text, '"', q + 1);
    if (close < 0) return null;
    const lf = nextOccurrence(text, "\n", q + 1);
    const cr = nextOccurrence(text, "\r", q + 1);
    if ((lf >= 0 && lf < close) || (cr >= 0 && cr < close)) {
      // the closing quote may open a string of its own
      q = close;
      continue;
    }
    const prefixed =
      q - 2 >= from && text[q - 2] === "%" && (text[q - 1] === "i" || text[q - 1] === "s");
    const s = prefixed ? q - 2 : q;
    return { index: s, length: close + 1 - s };
  }
  return null;
};

/** `^%[is]` (inside a string) */
const stringPrefix: Matcher = (text, from) =>
  from === 0 && text[0] === "%" && (text[1] === "i" || text[1] === "s")
    ? { index: 0, length: 2 }
    : null;

/** The class of the digits after `%b`, `%d` or `%x` (i flag), or undefined. */
function base(c: number): ((c: number) => boolean) | undefined {
  switch (lower(c)) {
    case 0x62:
      return isBit;
    case 0x64:
      return isDigit;
    case 0x78:
      return isHex;
    default:
      return undefined;
  }
}

/** `%(?:b[01]+-[01]+|d\d+-\d+|x[A-F\d]+-[A-F\d]+)` (i flag) */
const range: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    const ok = base(at(text, s + 1));
    if (!ok) continue;
    const a = run(text, s + 2, ok);
    if (a === s + 2 || text.charCodeAt(a) !== 0x2d) continue;
    const b = run(text, a + 1, ok);
    if (b > a + 1) return { index: s, length: b - s };
  }
  return null;
};

/** `%(?:b[01]+(?:\.[01]+)*|d\d+(?:\.\d+)*|x[A-F\d]+(?:\.[A-F\d]+)*)` (i flag) */
const terminal: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    const ok = base(at(text, s + 1));
    if (!ok) continue;
    let e = run(text, s + 2, ok);
    if (e === s + 2) continue;
    // `\.` taken only with a digit after it
    while (text.charCodeAt(e) === 0x2e && ok(at(text, e + 1))) e = run(text, e + 1, ok);
    return { index: s, length: e - s };
  }
  return null;
};

/** `(^|[^\w-])(?:\d*\*\d*|\d+)`: digits with a `*` after them take it and the digits after it. */
const repetition = afterStartOr(
  (c) => !isNamePart(c),
  (text, i) => {
    const d = run(text, i, isDigit);
    if (text.charCodeAt(d) === 0x2a) return run(text, d + 1, isDigit);
    return d > i ? d : -1;
  },
);

/** `[a-z][\w-]*` (letters as `letter` has them) or `<[^<>\r\n]*>` at `i`: the end, or -1. */
function nameEnd(text: string, i: number, letter: (c: number) => boolean): number {
  const c = at(text, i);
  if (c === 0x3c) {
    let k = i + 1;
    for (; k < text.length; k++) {
      const d = text.charCodeAt(k);
      if (d === 0x3c || d === 0x3e || d === 0x0a || d === 0x0d) break;
    }
    return text.charCodeAt(k) === 0x3e ? k + 1 : -1;
  }
  return c >= 0 && letter(c) ? run(text, i + 1, isNamePart) : -1;
}

/** `(^[ \t]*)(?:[a-z][\w-]*|<[^<>\r\n]*>)(?=\s*=)` (m flag): at the start of a line. */
const definitionName: Matcher = (text, from) => {
  for (let l = from; l <= text.length;) {
    if (isLineStart(text, l)) {
      const s = run(text, l, (c) => c === 0x20 || c === 0x09);
      const e = nameEnd(text, s, isLowerLetter);
      if (e >= 0 && text.charCodeAt(skipSpace(text, e)) === 0x3d)
        return { index: s, length: e - s };
    }
    // the next line start
    const t = nextLineEnd(text, l);
    if (t >= text.length) break;
    l = t + 1;
  }
  return null;
};

/** `<|>` */
const angle = oneOf("<>");

/** The core rules, in the regex's order (`CR` before `CRLF`). */
const CORE_RULES = [
  "alpha",
  "bit",
  "char",
  "cr",
  "crlf",
  "ctl",
  "digit",
  "dquote",
  "hexdig",
  "htab",
  "lf",
  "lwsp",
  "octet",
  "sp",
  "vchar",
  "wsp",
];

/** The core rules by first letter (lower case), in order. */
const CORE_BY_FIRST: Array<string[] | undefined> = [];
for (const w of CORE_RULES) (CORE_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `CORE_RULES(?![\w-])` at `i`, with `close` (`>` or nothing) before the lookahead: the end. */
function coreRuleEnd(text: string, i: number, close: string): number {
  const candidates = CORE_BY_FIRST[lower(at(text, i))];
  if (!candidates) return -1;
  for (const w of candidates) {
    if (!startsWithI(text, w, i)) continue;
    let e = i + w.length;
    if (close) {
      if (text[e] !== close) continue;
      e++;
    }
    if (!isNamePart(at(text, e))) return e;
  }
  return -1;
}

/**
 * `(?:(^|[^<\w-])CORE|<CORE>)(?![\w-])` (i flag; the `<…>` alternative has no lookbehind, so the
 * token keeps its `<`).
 */
const coreRule: Matcher = (text, from) => {
  // by the position `j` of the rule's name: the match starts at `j - 1` (the lookbehind
  // character or the `<`), or at 0 for `^`; only the start of a run of `[\w-]` can be one
  const n = text.length;
  for (let j = from; j < n; j++) {
    if (!isNamePart(text.charCodeAt(j))) continue;
    if (j === 0) {
      const e = coreRuleEnd(text, 0, "");
      if (e >= 0) return { index: 0, length: e };
    } else if (j > from && !isNamePart(text.charCodeAt(j - 1))) {
      if (text.charCodeAt(j - 1) === 0x3c) {
        const e = coreRuleEnd(text, j, ">");
        if (e >= 0) return { index: j - 1, length: e - j + 1 };
      } else {
        const e = coreRuleEnd(text, j, "");
        if (e >= 0) return { index: j, length: e - j };
      }
    }
    // past the run (no position inside it has a lookbehind character)
    while (j + 1 < n && isNamePart(text.charCodeAt(j + 1))) j++;
  }
  return null;
};

/** `(^|[^<\w-])[a-z][\w-]*|<[^<>\r\n]*>` (i flag; again `<…>` keeps its `<`) */
const rule: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (i === 0 && isLetter(text.charCodeAt(0))) {
      return { index: 0, length: run(text, 1, isNamePart) };
    }
    const c = text.charCodeAt(i);
    if (c !== 0x3c && !isNamePart(c) && isLetter(at(text, i + 1))) {
      return { index: i + 1, length: run(text, i + 2, isNamePart) - i - 1 };
    }
    if (c === 0x3c) {
      const e = nameEnd(text, i, isLetter);
      if (e >= 0) return { index: i, length: e - i };
    }
  }
  return null;
};

/** `=\/?|\/` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3d) return { index: i, length: text.charCodeAt(i + 1) === 0x2f ? 2 : 1 };
    if (c === 0x2f) return { index: i, length: 1 };
  }
  return null;
};

export const abnf: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true, inside: { punctuation: { match: stringPrefix } } },
  range: { match: range, alias: "number" },
  terminal: { match: terminal, alias: "number" },
  repetition: { match: repetition, alias: "operator" },
  definition: {
    match: definitionName,
    alias: "keyword",
    inside: { punctuation: { match: angle } },
  },
  "core-rule": {
    match: coreRule,
    alias: ["rule", "constant"],
    inside: { punctuation: { match: angle } },
  },
  rule: { match: rule, inside: { punctuation: { match: angle } } },
  operator: { match: operator },
  punctuation: { match: oneOf("()[]") },
};

export const definition: LanguageDefinition = { prism: "abnf", grammar: abnf };
