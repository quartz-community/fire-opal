// LOLCODE as Obsidian has it: prism-lolcode.js (no component changes it, no hook). Token types in
// Obsidian's order.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

/** `\bOBTW\s[\s\S]*?\sTLDR\b`: a block comment (it needs its `TLDR`). */
const blockComment: Matcher = (text, from) => {
  for (
    let s = nextOccurrence(text, "OBTW", from);
    s >= 0;
    s = nextOccurrence(text, "OBTW", s + 1)
  ) {
    if (isWord(at(text, s - 1)) || !isSpace(at(text, s + 4))) continue;
    // the lazy body stops at the first ` TLDR` (any `\s`) followed by a `\b`; the body may be
    // empty, so the `\s` before `TLDR` is at s + 5 or later
    for (
      let t = nextOccurrence(text, "TLDR", s + 6);
      t >= 0;
      t = nextOccurrence(text, "TLDR", t + 1)
    ) {
      if (isSpace(text.charCodeAt(t - 1)) && !isWord(at(text, t + 4)))
        return { index: s, length: t + 4 - s };
    }
    // no close for this one: none for any later one either
    return null;
  }
  return null;
};

/** `\bBTW.+`: a line comment (at least one character after `BTW`). */
const lineComment: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "BTW", from); s >= 0; s = nextOccurrence(text, "BTW", s + 1)) {
    if (isWord(at(text, s - 1))) continue;
    const c = at(text, s + 3);
    if (c < 0 || isLineTerminator(c)) continue;
    return { index: s, length: nextLineEnd(text, s + 3) - s };
  }
  return null;
};

/**
 * `"(?::.|[^":])*"` at the quote `s`: the end, or -1. The loop's two alternatives start with
 * different characters, and a `"` it takes is always the second half of a `:.`, never at an
 * iteration's end, so giving iterations back can't find a closing quote: the loop's stop decides.
 */
function stringEnd(text: string, s: number): number {
  return memoized(memo(text, "lolcode-string"), s + 1, (k) => {
    if (k >= text.length) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return { done: k + 1 };
    if (c === 0x3a) {
      const n = at(text, k + 1);
      return n < 0 || isLineTerminator(n) ? { done: -1 } : k + 2;
    }
    return k + 1;
  });
}

const string: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, '"', from); s >= 0; s = nextOccurrence(text, '"', s + 1)) {
    const end = stringEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `:O[^C]+C` for an opening `O` and a closing `C` (`:\{[^}]+\}`, `:\[[^\]]+\]`). */
function bracketed(open: string, close: string): Matcher {
  const opener = ":" + open;
  return (text, from) => {
    for (let s = text.indexOf(opener, from); s >= 0; s = text.indexOf(opener, s + 1)) {
      const e = text.indexOf(close, s + 2);
      if (e < 0) return null;
      if (e > s + 2) return { index: s, length: e + 1 - s };
    }
    return null;
  };
}

/** `[a-f\d]` (i flag, without `u`: ASCII only) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** `:\([a-f\d]+\)` (i flag) */
const hexSymbol: Matcher = (text, from) => {
  for (let s = text.indexOf(":(", from); s >= 0; s = text.indexOf(":(", s + 1)) {
    let e = s + 2;
    while (e < text.length && isHex(text.charCodeAt(e))) e++;
    if (e > s + 2 && text.charCodeAt(e) === 0x29) return { index: s, length: e + 1 - s };
  }
  return null;
};

/** `:[)>o":]` */
const charSymbol: Matcher = (text, from) => {
  for (let s = text.indexOf(":", from); s >= 0; s = text.indexOf(":", s + 1)) {
    const c = at(text, s + 1);
    if (c === 0x29 || c === 0x3e || c === 0x6f || c === 0x22 || c === 0x3a)
      return { index: s, length: 2 };
  }
  return null;
};

/** ASCII characters by what `number` does with them: 0 nothing, 1 a word character but not a digit, 2 a digit, 3 `-`, 4 `.` */
const NUMBER_CLASS = new Uint8Array(128);
for (let c = 0; c < 128; c++) NUMBER_CLASS[c] = isDigit(c) ? 2 : isWord(c) ? 1 : 0;
NUMBER_CLASS[0x2d] = 3;
NUMBER_CLASS[0x2e] = 4;

/** `(?:\B-)?(?:\b\d+(?:\.\d*)?|\B\.\d+)` */
const number: Matcher = (text, from) => {
  /** `\b\d+(?:\.\d*)?|\B\.\d+` at `i`: the end, or -1. */
  const unsigned = (i: number): number => {
    const c = at(text, i);
    if (isDigit(c)) {
      if (isWord(at(text, i - 1))) return -1;
      let e = i + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return e;
    }
    if (c === 0x2e && !isWord(at(text, i - 1)) && isDigit(at(text, i + 1))) {
      let e = i + 2;
      while (isDigit(at(text, e))) e++;
      return e;
    }
    return -1;
  };
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const k = c < 128 ? NUMBER_CLASS[c]! : 0;
    if (k === 0) continue;
    if (k === 1) {
      // inside a word no digit has a `\b` before it: skip the word
      while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      continue;
    }
    if (k === 3) {
      // `\B` before the `-`: no word character before it
      if (isWord(at(text, s - 1))) continue;
      const e = unsigned(s + 1);
      if (e >= 0) return { index: s, length: e - s };
      continue;
    }
    const e = unsigned(s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `(?=\s|,|$)` at `i` (no `m` flag: `$` is the end of the text). */
function endsPhrase(text: string, i: number): boolean {
  return i >= text.length || text.charCodeAt(i) === 0x2c || isSpace(text.charCodeAt(i));
}

/** A table of the (ASCII) characters in `chars`. */
function table(chars: Iterable<string>): Uint8Array {
  const t = new Uint8Array(128);
  for (const ch of chars) t[ch.charCodeAt(0)] = 1;
  return t;
}

/**
 * `(^|\s)` + something at `q` that starts with one of the ASCII characters in `first` (`core(q)`:
 * the end, or -1): the starts in the regex's order are 0 (by `^`, when searching from 0), then
 * each position after a `\s` at or after `from`.
 */
function afterSpace(first: Uint8Array, core: (text: string, q: number) => number): Matcher {
  return (text, from) => {
    if (from === 0) {
      const e = core(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    const n = text.length;
    for (let q = from + 1; q < n; q++) {
      const c = text.charCodeAt(q);
      if (c >= 128 || !first[c] || !isSpace(text.charCodeAt(q - 1))) continue;
      const e = core(text, q);
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/** Of `phrases` (in order), the first at `q` followed by `(?=\s|,|$)`: the end, or -1. */
function phraseAt(phrases: readonly string[]) {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of phrases) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text: string, q: number): number => {
    const candidates = byFirst[text.charCodeAt(q)];
    if (!candidates) return -1;
    for (const w of candidates) {
      if (text.startsWith(w, q) && endsPhrase(text, q + w.length)) return q + w.length;
    }
    return -1;
  };
}

/** `(^|\s)` + the first of `phrases` (in order) followed by `(?=\s|,|$)` */
function phrases(list: readonly string[]): Matcher {
  return afterSpace(table(list.map((w) => w[0]!)), phraseAt(list));
}

/** `(^|\s)(?:A )?(?:BUKKIT|NOOB|NUMBAR|NUMBR|TROOF|YARN)(?=\s|,|$)` */
const TYPES = ["BUKKIT", "NOOB", "NUMBAR", "NUMBR", "TROOF", "YARN"];
const typeAt = phraseAt(TYPES);
const symbol = afterSpace(table(["A", ...TYPES.map((w) => w[0]!)]), (text, q) => {
  if (text.startsWith("A ", q)) {
    const e = typeAt(text, q + 2);
    if (e >= 0) return e;
  }
  return typeAt(text, q);
});

/** `A(?=\s)` */
const typeArticle: Matcher = (text, from) => {
  for (let s = text.indexOf("A", from); s >= 0; s = text.indexOf("A", s + 1)) {
    if (isSpace(at(text, s + 1))) return { index: s, length: 1 };
  }
  return null;
};

/** `((?:^|\s)(?:PREFIXES) )[a-zA-Z]\w*`: the name after the first prefix (in order) at `q`. */
function named(prefixes: readonly string[]): Matcher {
  const firsts = table(prefixes.map((p) => p[0]!));
  /** The name's start and end after a prefix at `q`, or undefined. */
  const nameAt = (text: string, q: number): [number, number] | undefined => {
    for (const p of prefixes) {
      if (!text.startsWith(p, q)) continue;
      const n = q + p.length;
      const c = at(text, n);
      if (!((c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a))) continue;
      let e = n + 1;
      while (isWord(at(text, e))) e++;
      return [n, e];
    }
    return undefined;
  };
  return (text, from) => {
    if (from === 0) {
      const m = nameAt(text, 0);
      if (m) return { index: m[0], length: m[1] - m[0] };
    }
    const n = text.length;
    for (let q = from + 1; q < n; q++) {
      const c = text.charCodeAt(q);
      if (c >= 128 || !firsts[c] || !isSpace(text.charCodeAt(q - 1))) continue;
      const m = nameAt(text, q);
      if (m) return { index: m[0], length: m[1] - m[0] };
    }
    return null;
  };
}

const KEYWORDS = [
  "AN",
  "FOUND YR",
  "GIMMEH",
  "GTFO",
  "HAI",
  "HAS A",
  "HOW IZ I",
  "I HAS A",
  "I IZ",
  "IF U SAY SO",
  "IM IN YR",
  "IM OUTTA YR",
  "IS NOW A",
  "IS NOW",
  "ITZ A",
  "ITZ",
  "IZ",
  "KTHX",
  "KTHXBYE",
  "LIEK A",
  "LIEK",
  "MAEK",
  "MEBBE",
  "MKAY",
  "NERFIN",
  "NO WAI",
  "O HAI IM",
  "O RLY?",
  "OIC",
  "OMG",
  "OMGWTF",
  "R",
  "SMOOSH",
  "SRS",
  "TIL",
  "UPPIN",
  "VISIBLE",
  "WILE",
  "WTF?",
  "YA RLY",
  "YR",
];

/** `'Z(?=\s|,|$)` */
const possessive: Matcher = (text, from) => {
  for (let s = text.indexOf("'Z", from); s >= 0; s = text.indexOf("'Z", s + 1)) {
    if (endsPhrase(text, s + 2)) return { index: s, length: 2 };
  }
  return null;
};

const OPERATORS = [
  "NOT",
  "BOTH SAEM",
  "DIFFRINT",
  ...[
    "ALL",
    "ANY",
    "BIGGR",
    "BOTH",
    "DIFF",
    "EITHER",
    "MOD",
    "PRODUKT",
    "QUOSHUNT",
    "SMALLR",
    "SUM",
    "WON",
  ].map((w) => w + " OF"),
];

/** `\.{3}|…|,|!` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2c || c === 0x21 || c === 0x2026) return { index: s, length: 1 };
    if (c === 0x2e && text.startsWith("...", s)) return { index: s, length: 3 };
  }
  return null;
};

export const lolcode: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment }],
  string: {
    match: string,
    greedy: true,
    inside: {
      variable: { match: bracketed("{", "}") },
      symbol: [{ match: hexSymbol }, { match: bracketed("[", "]") }, { match: charSymbol }],
    },
  },
  number: { match: number },
  symbol: { match: symbol, inside: { keyword: { match: typeArticle } } },
  label: { match: named(["IM IN YR ", "IM OUTTA YR "]), alias: "string" },
  function: { match: named(["HOW IZ I ", "I IZ ", "IZ "]) },
  keyword: [{ match: phrases(KEYWORDS) }, { match: possessive }],
  boolean: { match: phrases(["FAIL", "WIN"]) },
  variable: { match: phrases(["IT"]) },
  operator: { match: phrases(OPERATORS) },
  punctuation: { match: punctuation },
};

export const definition: LanguageDefinition = { prism: "lolcode", grammar: lolcode };
