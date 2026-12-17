// Bro (Zeek) as Obsidian has it: prism-bro.js, unchanged by other components. Token types in
// Obsidian's order.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

/** `(^|[^\\$])#.*`: a `#` at the start of the fragment, or after anything but `\` and `$`. */
const comment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (q === 0) {
      // `^` holds only with lastIndex 0
      if (from !== 0) continue;
    } else {
      // the lookbehind character starts at `from` or later
      if (q - 1 < from) continue;
      const b = text.charCodeAt(q - 1);
      if (b === 0x5c || b === 0x24) continue;
    }
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * The end of a string's body from `k` (just after the opening quote `q`), past the closing quote,
 * or -1: `(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1`. A backslash takes `\r\n` or any one
 * character; an unescaped CR or LF, or the end of the text, fails the string. Nothing can be given
 * back to another choice, so the scan decides alone, and it doesn't depend on where it started.
 */
function stringEnd(text: string, k: number, q: number, name: string): number {
  return memoized(memo(text, name), k, (i) => {
    if (i >= text.length) return { done: -1 };
    const c = text.charCodeAt(i);
    if (c === q) return { done: i + 1 };
    if (c === 0x5c) {
      if (i + 1 >= text.length) return { done: -1 };
      return text.charCodeAt(i + 1) === 0x0d && text.charCodeAt(i + 2) === 0x0a ? i + 3 : i + 2;
    }
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return i + 1;
  });
}

/** `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy) */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const end = stringEnd(text, d + 1, 0x22, "bro-string-double");
      if (end >= 0) return { index: d, length: end - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const end = stringEnd(text, s + 1, 0x27, "bro-string-single");
      if (end >= 0) return { index: s, length: end - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `\b[TF]\b` */
const boolean: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if ((c === 0x54 || c === 0x46) && isBoundary(text, i) && isBoundary(text, i + 1))
      return { index: i, length: 1 };
  }
  return null;
};

/** The end of the word (`\w*`) from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * A word in `list` at a `\b` (only a word's start: the words begin with a letter), then
 * `[ \t]+`, at `from` or later; `name(text, at)` gives the end of the token at `at`, or -1.
 * `fold`: ASCII case is ignored (`i` without `u`).
 */
function afterWord(
  list: readonly string[],
  fold: boolean,
  name: (text: string, at: number) => number,
): Matcher {
  const has = (text: string, i: number, w: string) => {
    if (!fold) return text.startsWith(w, i);
    if (i + w.length > text.length) return false;
    for (let k = 0; k < w.length; k++) {
      const c = text.charCodeAt(i + k);
      if ((c >= 0x41 && c <= 0x5a ? c + 0x20 : c) !== w.charCodeAt(k)) return false;
    }
    return true;
  };
  // the words' first letters (either case with `fold`)
  const first = new Uint8Array(128);
  for (const w of list) {
    first[w.charCodeAt(0)] = 1;
    if (fold) first[w.toUpperCase().charCodeAt(0)] = 1;
  }
  return (text, from) => {
    for (let i = from; i < text.length; i++) {
      const c = text.charCodeAt(i);
      if (!isWord(c)) continue;
      if (first[c] && isBoundary(text, i)) {
        for (const w of list) {
          if (!has(text, i, w)) continue;
          let k = i + w.length;
          const c = at(text, k);
          if (c !== 0x20 && c !== 0x09) continue;
          while (at(text, k) === 0x20 || at(text, k) === 0x09) k++;
          const end = name(text, k);
          if (end >= 0) return { index: k, length: end - k };
        }
      }
      // past the word: no word starts inside it
      i = wordEnd(text, i) - 1;
    }
    return null;
  };
}

/** `\w+(?:::\w+)?` at `i` */
function functionName(text: string, i: number): number {
  const e = wordEnd(text, i);
  if (e === i) return -1;
  if (at(text, e) === 0x3a && at(text, e + 1) === 0x3a) {
    const f = wordEnd(text, e + 2);
    if (f > e + 2) return f;
  }
  return e;
}

/** `\w+` at `i` */
function constantName(text: string, i: number): number {
  const e = wordEnd(text, i);
  return e > i ? e : -1;
}

/** `(\b(?:event|function|hook)[ \t]+)\w+(?:::\w+)?` */
const fn = afterWord(["event", "function", "hook"], false, functionName);

/** `(\bconst[ \t]+)\w+` (`i`) */
const constant = afterWord(["const"], true, constantName);

/** The directives after `@`, in the regex's order (`ifn?def` and `(?:end)?if` spelt out). */
const DIRECTIVES = [
  "load-plugin",
  "load-sigs",
  "load",
  "unload",
  "prefixes",
  "ifdef",
  "ifndef",
  "else",
  "endif",
  "if",
  "DIR",
  "FILENAME",
];

/** The attribute names, which may follow `&`. */
const ATTRIBUTES = [
  "add_func",
  "create_expire",
  "default",
  "delete_func",
  "encrypt",
  "error_handler",
  "expire_func",
  "group",
  "log",
  "mergeable",
  "optional",
  "persistent",
  "priority",
  "raw_output",
  "read_expire",
  "redef",
  "rotate_interval",
  "rotate_size",
  "synchronized",
  "type_column",
  "write_expire",
];

/** The attribute names by first character (all ASCII), in order. */
const ATTRIBUTES_BY_FIRST: Array<string[] | undefined> = [];
for (const a of ATTRIBUTES) (ATTRIBUTES_BY_FIRST[a.charCodeAt(0)] ??= []).push(a);

/** The characters a builtin can start with: `@`, `&` and the attribute names' first letters. */
const BUILTIN_FIRST = new Uint8Array(128);
BUILTIN_FIRST[0x40] = 1;
BUILTIN_FIRST[0x26] = 1;
for (const a of ATTRIBUTES) BUILTIN_FIRST[a.charCodeAt(0)] = 1;

/** The attribute names' first two characters (`first * 128 + second`). */
const ATTRIBUTE_PAIRS = new Uint8Array(128 * 128);
for (const a of ATTRIBUTES) ATTRIBUTE_PAIRS[a.charCodeAt(0) * 128 + a.charCodeAt(1)] = 1;

/** The length of an attribute name at `i` (no `\b` on either side), or 0. */
function attributeAt(text: string, i: number): number {
  const c = at(text, i);
  const d = at(text, i + 1);
  if (c < 0 || c >= 128 || d < 0 || d >= 128 || !ATTRIBUTE_PAIRS[c * 128 + d]) return 0;
  const list = ATTRIBUTES_BY_FIRST[c];
  if (list) for (const a of list) if (text.startsWith(a, i)) return a.length;
  return 0;
}

/** `@(?:load(?:-(?:plugin|sigs))?|unload|…|FILENAME)|&?(?:add_func|…|write_expire)` */
const builtin: Matcher = (text, from): Match | null => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c >= 128 || !BUILTIN_FIRST[c]) continue;
    if (c === 0x40) {
      for (const d of DIRECTIVES) {
        if (text.startsWith(d, i + 1)) return { index: i, length: d.length + 1 };
      }
    } else if (c === 0x26) {
      const n = attributeAt(text, i + 1);
      if (n) return { index: i, length: n + 1 };
    } else {
      const n = attributeAt(text, i);
      if (n) return { index: i, length: n };
    }
  }
  return null;
};

const keyword = words([
  "add",
  "addr",
  "alarm",
  "any",
  "bool",
  "break",
  "const",
  "continue",
  "count",
  "delete",
  "double",
  "else",
  "enum",
  "event",
  "export",
  "file",
  "for",
  "function",
  "global",
  "hook",
  "if",
  "in",
  "int",
  "interval",
  "local",
  "module",
  "next",
  "of",
  "opaque",
  "pattern",
  "port",
  "print",
  "record",
  "return",
  "schedule",
  "set",
  "string",
  "subnet",
  "table",
  "time",
  "timeout",
  "using",
  "vector",
  "when",
]);

/** `--?|\+\+?|!=?=?|<=?|>=?|==?=?|&&|\|\|?|\?|\*|\/|~|\^|%` at `s`: the length, or 0. */
function operatorAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
    case 0x7c: // |
      return n === c ? 2 : 1;
    case 0x21: // !
    case 0x3d: // =
      return n === 0x3d ? (at(text, s + 2) === 0x3d ? 3 : 2) : 1;
    case 0x3c: // <
    case 0x3e: // >
      return n === 0x3d ? 2 : 1;
    case 0x26: // &
      return n === 0x26 ? 2 : 0;
    case 0x3f: // ?
    case 0x2a: // *
    case 0x2f: // /
    case 0x7e: // ~
    case 0x5e: // ^
    case 0x25: // %
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const n = operatorAt(text, s);
    if (n) return { index: s, length: n };
  }
  return null;
};

const lower = (c: number) => (c >= 0x41 && c <= 0x5a ? c + 0x20 : c);
const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of `(?:e[+-]?\d+)?` (`i`) at `e`. */
function exponentEnd(text: string, e: number): number {
  if (lower(at(text, e)) !== 0x65) return e;
  let k = e + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  if (!isDigit(at(text, k))) return e;
  while (isDigit(at(text, k))) k++;
  return k;
}

/** `\b0x[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (`i`) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isDigit(c)) {
      if (!isBoundary(text, s)) continue;
      if (c === 0x30 && lower(at(text, s + 1)) === 0x78) {
        let e = s + 2;
        while (isHex(at(text, e))) e++;
        // giving back hex digits never reaches a `\b` (they are all word characters)
        if (e > s + 2 && !isWord(at(text, e))) return { index: s, length: e - s };
      }
      let e = s + 1;
      while (isDigit(at(text, e))) e++;
      if (at(text, e) === 0x2e) {
        e++;
        while (isDigit(at(text, e))) e++;
      }
      return { index: s, length: exponentEnd(text, e) - s };
    }
    // `\B` before a `.`: no word character before it
    if (c === 0x2e && !isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
      let e = s + 2;
      while (isDigit(at(text, e))) e++;
      return { index: s, length: exponentEnd(text, e) - s };
    }
  }
  return null;
};

export const bro: Grammar = {
  comment: {
    match: comment,
    inside: { italic: { match: words(["FIXME", "TODO", "XXX"]) } },
  },
  string: { match: string, greedy: true },
  boolean: { match: boolean },
  function: { match: fn },
  builtin: { match: builtin },
  constant: { match: constant },
  keyword: { match: keyword },
  operator: { match: operator },
  number: { match: number },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "bro", grammar: bro };
