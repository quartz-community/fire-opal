// PeopleCode as Obsidian has it: prism-peoplecode.js (no other component changes it, no hook).
// Token types in Obsidian's order.
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** Words (lower case) by their first character, in the given order. */
function byFirst(list: readonly string[]): Array<string[] | undefined> {
  const table: Array<string[] | undefined> = [];
  for (const w of list) (table[w.charCodeAt(0)] ??= []).push(w);
  return table;
}

/**
 * The end of the nested comment's body that starts at `k` (after `<*`):
 * `(?:[^<*]|\*(?!>)|<(?!\*)|<\*(?:(?!\*>)[\s\S])*\*>)*\*>`, or -1. Each loop position takes one
 * alternative only, and the loop can only stop at a `*>` (or at a `<*` without a `*>` after it,
 * where the whole match fails: giving back iterations never lands on a `*>`), so the first `*>`
 * that isn't inside an inner `<* … *>` ends it.
 */
function nestedEnd(text: string, k: number): number {
  // memoized on the text this one is a fragment of: the comment isn't greedy, so every match
  // leaves a new fragment, and a scan memoized per fragment would run again on each
  const [root, offset] = located(text);
  const e = memoized(memo(root, "peoplecode-nested"), k + offset, (p) => {
    if (p >= root.length) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === 0x2a /* * */) return root.charCodeAt(p + 1) === 0x3e ? { done: p + 2 } : p + 1;
    if (c === 0x3c /* < */ && root.charCodeAt(p + 1) === 0x2a) {
      const close = nextOccurrence(root, "*>", p + 2);
      return close < 0 ? { done: -1 } : close + 2;
    }
    return p + 1;
  });
  // the fragment's scan is the text's up to the fragment's end: an end inside it stands, an end
  // after it (or none) is none there
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

const OPENERS = ["/*", "REM", "<*", "/+"] as const;

/**
 * `\/\*[\s\S]*?\*\/|\bREM[^;]*;|<\*(?:…)*\*>|\/\+[\s\S]*?\+\/`: a block comment, `REM` (case
 * matters, `\b` only before it) up to the next `;`, a nested `<* *>` comment or a `/+ +/` one.
 * At most one alternative can start at a position.
 */
const comment: Matcher = (text, from) => {
  // the next position of each opener, found by lookup and kept until passed
  const next = [-2, -2, -2, -2];
  let pos = from;
  for (;;) {
    let q = Infinity;
    let which = -1;
    for (let j = 0; j < 4; j++) {
      if (next[j] !== -1 && next[j]! < pos) next[j] = nextOccurrence(text, OPENERS[j]!, pos);
      const n = next[j]!;
      if (n >= 0 && n < q) {
        q = n;
        which = j;
      }
    }
    if (which < 0) return null;
    pos = q + 1;
    if (which === 0) {
      const close = nextOccurrence(text, "*/", q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    } else if (which === 1) {
      if (isWord(at(text, q - 1))) continue;
      const semi = nextOccurrence(text, ";", q + 3);
      if (semi >= 0) return { index: q, length: semi + 1 - q };
    } else if (which === 2) {
      const end = nestedEnd(text, q + 2);
      if (end >= 0) return { index: q, length: end - q };
    } else {
      const close = nextOccurrence(text, "+/", q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
    }
  }
};

/**
 * The end of `Q(?:QQ|[^Q\r\n])*Q(?!Q)` whose body starts at `k`, or -1: doubled quotes are taken
 * in pairs, a single quote closes (nothing follows it but another character), and a line break
 * or the end leaves it unclosed (giving iterations back never finds a quote not followed by one).
 */
function quotedEnd(text: string, k: number, q: number, name: string): number {
  return memoized(memo(text, name), k, (p) => {
    if (p >= text.length) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === q) return text.charCodeAt(p + 1) === q ? p + 2 : { done: p + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return p + 1;
  });
}

/** `'(?:''|[^'\r\n])*'(?!')|"(?:""|[^"\r\n])*"(?!")` */
const string: Matcher = (text, from) => {
  let single = -2;
  let double = -2;
  let pos = from;
  for (;;) {
    if (single !== -1 && single < pos) single = nextOccurrence(text, "'", pos);
    if (double !== -1 && double < pos) double = nextOccurrence(text, '"', pos);
    let q: number;
    if (single < 0) q = double;
    else if (double < 0) q = single;
    else q = Math.min(single, double);
    if (q < 0) return null;
    const isSingle = q === single;
    const end = isSingle
      ? quotedEnd(text, q + 1, 0x27, "peoplecode-single")
      : quotedEnd(text, q + 1, 0x22, "peoplecode-double");
    if (end >= 0) return { index: q, length: end - q };
    pos = q + 1;
  }
};

/** `%\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    let e = s + 1;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `((?:^|[^\w-])(?:KEYWORDS)\s+)\w+` + `tail` (i flag): a keyword at the start of the text or
 * after a character that is neither a word character nor `-` (at `from` or later), whitespace,
 * then a name; the token is the name (and what `tail` adds to it). `\s` and `\w` are disjoint,
 * so no backtracking changes the result.
 */
function afterKeyword(
  list: readonly string[],
  tail: (text: string, end: number) => number,
): Matcher {
  const table = byFirst(list);
  return (text, from) => {
    const n = text.length;
    for (let s = from === 0 ? 0 : from + 1; s < n; s++) {
      const c = text.charCodeAt(s);
      if (isWord(c)) {
        const candidates = table[lower(c)];
        if (
          candidates &&
          (s === 0 || text.charCodeAt(s - 1) !== 0x2d) &&
          !isWord(at(text, s - 1))
        ) {
          for (const w of candidates) {
            if (!startsWithI(text, w, s)) continue;
            let k = s + w.length;
            if (k >= n || !isSpace(text.charCodeAt(k))) continue;
            while (k < n && isSpace(text.charCodeAt(k))) k++;
            if (k >= n || !isWord(text.charCodeAt(k))) continue;
            let e = k + 1;
            while (e < n && isWord(text.charCodeAt(e))) e++;
            e = tail(text, e);
            return { index: k, length: e - k };
          }
        }
        // past the word: no position inside it has a usable character before it
        while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
      }
    }
    return null;
  };
}

/** `((?:^|[^\w-])(?:function|method)\s+)\w+` (i flag) */
const functionDefinition = afterKeyword(["function", "method"], (_, e) => e);

/** `(?::\w+)*` after the name */
function colonWords(text: string, e: number): number {
  while (text.charCodeAt(e) === 0x3a && isWord(at(text, e + 1))) {
    e += 2;
    while (e < text.length && isWord(text.charCodeAt(e))) e++;
  }
  return e;
}

/** `((?:^|[^-\w])(?:as|catch|…|returns)\s+)\w+(?::\w+)*` (i flag) */
const className = afterKeyword(
  [
    "as",
    "catch",
    "class",
    "component",
    "create",
    "extends",
    "global",
    "implements",
    "instance",
    "local",
    "of",
    "property",
    "returns",
  ],
  colonWords,
);

/** `\b(?:…)\b` (i flag, words in lower case): the first word in order that ends at a `\b`. */
function wordsI(list: readonly string[]): Matcher {
  const table = byFirst(list);
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      const candidates = table[lower(c)];
      if (candidates && !isWord(at(text, i - 1))) {
        for (const w of candidates) {
          if (startsWithI(text, w, i) && !isWord(at(text, i + w.length)))
            return { index: i, length: w.length };
        }
      }
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    }
    return null;
  };
}

/** The keyword alternation, in the regex's order (`when-other` before `when`, `returns` before `return`). */
const keyword = wordsI([
  "abstract",
  "alias",
  "as",
  "catch",
  "class",
  "component",
  "constant",
  "create",
  "declare",
  "else",
  "end-class",
  "end-evaluate",
  "end-for",
  "end-function",
  "end-get",
  "end-if",
  "end-method",
  "end-set",
  "end-try",
  "end-while",
  "evaluate",
  "extends",
  "for",
  "function",
  "get",
  "global",
  "if",
  "implements",
  "import",
  "instance",
  "library",
  "local",
  "method",
  "null",
  "of",
  "out",
  "peoplecode",
  "private",
  "program",
  "property",
  "protected",
  "readonly",
  "ref",
  "repeat",
  "returns",
  "return",
  "set",
  "step",
  "then",
  "throw",
  "to",
  "try",
  "until",
  "value",
  "when-other",
  "when",
  "while",
]);

/** `\b(?:and|not|or)\b` (i flag) */
const operatorKeyword = wordsI(["and", "not", "or"]);

/** `[_a-z]` with the i flag (ASCII only) */
function isNameStart(c: number): boolean {
  const l = lower(c);
  return c === 0x5f || (l >= 0x61 && l <= 0x7a);
}

/**
 * `[_a-z]\w*(?=\s*\()` (i flag): no `\b`, so the name starts at the first letter or `_` of a word
 * run whose end is followed by `\s*(` (giving back `\w*` leaves a word character before the
 * lookahead, which fails).
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  let i = from;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) {
      i++;
      continue;
    }
    let e = i + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    let k = e;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    if (text.charCodeAt(k) === 0x28) {
      for (let s = i; s < e; s++)
        if (isNameStart(text.charCodeAt(s))) return { index: s, length: e - s };
    }
    i = k > e ? k : e;
  }
  return null;
};

/** `\b(?:false|true)\b` (i flag) */
const boolean = wordsI(["false", "true"]);

/**
 * `\b\d+(?:\.\d+)?\b`: digits at a word start; a fraction when it ends at a `\b`, else the
 * integer part when a `\b` follows it (a `.` does).
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      let e = s + 1;
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      if (text.charCodeAt(e) === 0x2e && isDigit(at(text, e + 1))) {
        let f = e + 2;
        while (f < n && isDigit(text.charCodeAt(f))) f++;
        if (!isWord(at(text, f))) return { index: s, length: f - s };
        return { index: s, length: e - s };
      }
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `<>|[<>]=?|!=|\*\*|[-+*\/|=@]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    const d = at(text, s + 1);
    switch (c) {
      case 0x3c /* < */:
        return { index: s, length: d === 0x3e || d === 0x3d ? 2 : 1 };
      case 0x3e /* > */:
        return { index: s, length: d === 0x3d ? 2 : 1 };
      case 0x21 /* ! */:
        if (d === 0x3d) return { index: s, length: 2 };
        break;
      case 0x2a /* * */:
        return { index: s, length: d === 0x2a ? 2 : 1 };
      case 0x2d:
      case 0x2b:
      case 0x2f:
      case 0x7c:
      case 0x3d:
      case 0x40:
        return { index: s, length: 1 };
    }
  }
  return null;
};

export const peoplecode: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  variable: { match: variable },
  "function-definition": { match: functionDefinition, alias: "function" },
  "class-name": { match: className, inside: { punctuation: { match: oneOf(":") } } },
  keyword: { match: keyword },
  "operator-keyword": { match: operatorKeyword, alias: "operator" },
  function: { match: fn },
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf(":.;,()[]") },
};

export const definition: LanguageDefinition = { prism: "peoplecode", grammar: peoplecode };
