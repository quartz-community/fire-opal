// Smali as Obsidian has it: prism-smali.js (no other component changes it, no hook). Token types
// in Obsidian's order. Only `string` is greedy; every other pattern runs on the text between the
// tokens found before it, where `^` holds at the fragment's start.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import type { LanguageDefinition } from "./definition";
import { literal, oneOf } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";

const BACKTICK = 0x60;
const SLASH = 0x2f;
const DOLLAR = 0x24;
const DOT = 0x2e;
const DASH = 0x2d;
const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const COLON = 0x3a;
const SEMICOLON = 0x3b;
const LPAREN = 0x28;
const L = 0x4c;

/** An ASCII letter in lower case (`/i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/** `[\w$]` */
function isWordDollar(c: number): boolean {
  return c === DOLLAR || isWord(c);
}

/** `[\w.-]` (what the lookbehinds refuse and the lookaheads `(?![\w.-])` refuse) */
function isWordDotDash(c: number): boolean {
  return c === DOT || c === DASH || isWord(c);
}

/** `[BCDFIJSVZ]` */
function isBuiltinType(c: number): boolean {
  return (
    c === 0x42 || // B
    c === 0x43 || // C
    c === 0x44 || // D
    c === 0x46 || // F
    c === 0x49 || // I
    c === 0x4a || // J
    c === 0x53 || // S
    c === 0x56 || // V
    c === 0x5a // Z
  );
}

/**
 * `(^|[^\w.-])` before a core at `p`, with `lastIndex = from`: `^` only at the text's start (and
 * only when the search starts there), otherwise the character before has to be at `from` or
 * later.
 */
function afterNonWord(text: string, from: number, p: number): boolean {
  if (p === 0) return from === 0;
  return p - 1 >= from && !isWordDotDash(text.charCodeAt(p - 1));
}

/** Characters of a run scanned inline before its memo is used (see `runEnd`). */
const RUN_INLINE = 64;

/** A memoized run end in the text `text` is a fragment of: mapped back (clipped to the fragment). */
function runEnd(text: string, i: number, name: string, inRun: (c: number) => boolean): number {
  // the first characters inline (a memo records nothing in its first steps anyway): most runs
  // are short, and the class-name loop asks for one per segment
  const stop = Math.min(text.length, i + RUN_INLINE);
  while (i < stop && inRun(text.charCodeAt(i))) i++;
  if (i < stop || i === text.length) return i;
  const [root, offset] = located(text);
  const e = memoized(memo(root, name), i + offset, (k) =>
    k < root.length && inRun(root.charCodeAt(k)) ? k + 1 : { done: k },
  );
  return Math.min(e, offset + text.length) - offset;
}

/** The end of the `\w*` run at `i`. */
function wordRunEnd(text: string, i: number): number {
  return runEnd(text, i, "smali-word-run", isWord);
}

/** The end of the `[\w$]*` run at `i`. */
function wordDollarRunEnd(text: string, i: number): number {
  return runEnd(text, i, "smali-word-dollar-run", isWordDollar);
}

/**
 * `` `[^`\r\n]*` `` at `i` (a backtick): the end, or -1. The run can't hold a backtick, so giving
 * it back can't help: the first backtick, CR or LF decides. Memoized on the whole text: the
 * closing backtick of a run from a position doesn't depend on where the run started.
 */
function backtickedEnd(text: string, i: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "smali-backticked"), i + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === BACKTICK) return { done: k + 1 };
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

/**
 * `(?:\w+|`[^`\r\n]*`)\/` at `q`: the end, or -1. `\w+` can only give back word characters, which
 * aren't `/`, so only its longest run counts.
 */
function segmentEnd(text: string, q: number): number {
  if (q >= text.length) return -1;
  const c = text.charCodeAt(q);
  let e: number;
  if (isWord(c)) e = wordRunEnd(text, q + 1);
  else if (c === BACKTICK) e = backtickedEnd(text, q);
  else return -1;
  return e >= 0 && at(text, e) === SLASH ? e + 1 : -1;
}

/**
 * `(?:(?:\w+|`[^`\r\n]*`)\/)*` at `q`: where the loop stops (it takes as many segments as there
 * are; each one's end is fixed). Memoized on the fragment: from any position the loop passes, it
 * stops at the same place.
 */
function segmentsEnd(text: string, q: number): number {
  return memoized(memo(text, "smali-segments"), q, (k) => {
    const e = segmentEnd(text, k);
    return e < 0 ? { done: k } : e;
  });
}

/**
 * `(?:[\w$]+|`[^`\r\n]*`)` at `q`: the end, or -1 (the longest run: anything shorter leaves a
 * `[\w$]`, which neither `/`, `\s` nor `;` is).
 */
function lastPartEnd(text: string, q: number): number {
  if (q >= text.length) return -1;
  const c = text.charCodeAt(q);
  if (isWordDollar(c)) return wordDollarRunEnd(text, q + 1);
  return c === BACKTICK ? backtickedEnd(text, q) : -1;
}

/**
 * `class-name`'s core at `p` (an `L`): `L(?:(?:\w+|`…`)\/)*(?:[\w$]+|`…`)(?=\s*;)`: the end, or -1.
 * The loop takes every segment it can; giving one back makes the last part start where that
 * segment started, and the last part then ends where the segment did (at its `/`), where the
 * lookahead fails. So only the full loop counts.
 */
function classNameEnd(text: string, p: number): number {
  const c = at(text, p + 1);
  if (c !== BACKTICK && !isWordDollar(c)) return -1;
  const q = segmentsEnd(text, p + 1);
  const e = lastPartEnd(text, q);
  if (e < 0) return -1;
  let k = e;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return at(text, k) === SEMICOLON ? e : -1;
}

/** `(^|[^L])L(?:(?:\w+|`[^`\r\n]*`)\/)*(?:[\w$]+|`[^`\r\n]*`)(?=\s*;)` */
const className: Matcher = (text, from) => {
  for (let p = text.indexOf("L", from); p >= 0; p = text.indexOf("L", p + 1)) {
    if (p === 0 ? from !== 0 : p - 1 < from || text.charCodeAt(p - 1) === L) continue;
    const e = classNameEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/**
 * Inside `class-name`: `(^L|\/)(?:[\w$]+|`[^`\r\n]*`)$`. The part has to reach the text's end: a
 * `[\w$]` run (it starts where the last run of `[\w$]` does) or a backticked name (it starts at
 * the backtick before the last one).
 */
const innerClassName: Matcher = (text, from) => {
  const n = text.length;
  if (n === 0) return null;
  let start: number;
  if (isWordDollar(text.charCodeAt(n - 1))) {
    start = n - 1;
    while (start > 0 && isWordDollar(text.charCodeAt(start - 1))) start--;
  } else if (text.charCodeAt(n - 1) === BACKTICK) {
    start = n - 2;
    while (start >= 0) {
      const c = text.charCodeAt(start);
      if (c === BACKTICK || c === 0x0a || c === 0x0d) break;
      start--;
    }
    if (start < 0 || text.charCodeAt(start) !== BACKTICK) return null;
  } else return null;
  // the part starts at `start` or later; `[\w$]+` may start anywhere in its run (with `/` or `^L`
  // before it), a backticked name only at `start`
  const runOfWords = text.charCodeAt(n - 1) !== BACKTICK;
  for (let q = Math.max(start, 1); q <= (runOfWords ? n - 1 : start); q++) {
    const before = q - 1;
    if (before < from) continue;
    if (before === 0 && text.charCodeAt(0) === L) return { index: q, length: n - q };
    if (text.charCodeAt(before) === SLASH) return { index: q, length: n - q };
  }
  return null;
};

/** Inside `class-name`: `^(L)(?:(?:\w+|`[^`\r\n]*`)\/)+` */
const namespace: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== L) return null;
  const e = segmentsEnd(text, 1);
  return e > 1 ? { index: 1, length: e - 1 } : null;
};

/** Inside `class-name`: `^L` */
const builtinL: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === L ? { index: 0, length: 1 } : null;

/**
 * `"(?:[^\r\n\\"]|\\.)*"` at `q` (a `"`): the end, or -1. No unit starts with a `"`, so giving
 * units back can't put one next: the first `"` the units reach closes it. A CR or LF fails it, as
 * does a backslash before a line terminator (U+2028 too: `.`) or at the end. Memoized on the
 * whole text.
 */
function doubleQuotedEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "smali-string-double"), q + 1 + offset, (k) => {
    if (k >= root.length) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === QUOTE) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= root.length || isLineTerminator(root.charCodeAt(k + 1))) return { done: -1 };
      return k + 2;
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/**
 * `'(?:[^\r\n\\']|\\(?:.|u[\da-fA-F]{4}))'` at `q` (a `'`): the end, or -1. One unit, then `'`:
 * `\u` is first taken as `\` + any character, and only when no `'` follows, as `\u` + four hex
 * digits.
 */
function singleQuotedEnd(text: string, q: number): number {
  const c = at(text, q + 1);
  if (c < 0 || c === 0x0a || c === 0x0d || c === APOSTROPHE) return -1;
  if (c !== BACKSLASH) return at(text, q + 2) === APOSTROPHE ? q + 3 : -1;
  const d = at(text, q + 2);
  if (d >= 0 && !isLineTerminator(d) && at(text, q + 3) === APOSTROPHE) return q + 4;
  if (d !== 0x75) return -1;
  for (let k = q + 3; k < q + 7; k++) if (!isHex(at(text, k))) return -1;
  return at(text, q + 7) === APOSTROPHE ? q + 8 : -1;
}

/** `string`: the first `"` or `'` (whichever comes first) that starts a closed string. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const e = doubleQuotedEnd(text, d);
      if (e >= 0) return { index: d, length: e - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const e = singleQuotedEnd(text, s);
      if (e >= 0) return { index: s, length: e - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

/** `#.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, "#", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** `([();\[])[BCDFIJSVZ]+` */
const builtinAfterPunctuation: Matcher = (text, from) => {
  for (let i = from; i + 1 < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c !== 0x28 && c !== 0x29 && c !== SEMICOLON && c !== 0x5b) continue;
    let e = i + 1;
    while (e < text.length && isBuiltinType(text.charCodeAt(e))) e++;
    if (e > i + 1) return { index: i + 1, length: e - i - 1 };
  }
  return null;
};

/** `([\w$>]:)[BCDFIJSVZ]` */
const builtinAfterColon: Matcher = (text, from) => {
  for (let i = text.indexOf(":", from + 1); i >= 0; i = text.indexOf(":", i + 1)) {
    const c = text.charCodeAt(i - 1);
    if ((c === 0x3e || isWordDollar(c)) && isBuiltinType(at(text, i + 1)))
      return { index: i + 1, length: 1 };
  }
  return null;
};

/** `(\.end\s+)[\w-]+`: `\s+` can only give back spaces, which aren't `[\w-]`. */
const endKeyword: Matcher = (text, from) => {
  for (let i = text.indexOf(".end", from); i >= 0; i = text.indexOf(".end", i + 1)) {
    let k = i + 4;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    if (k === i + 4) continue;
    let e = k;
    while (e < text.length && (isWord(text.charCodeAt(e)) || text.charCodeAt(e) === DASH)) e++;
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

/** `(^|[^\w.-])\.(?!\d)[\w-]+` */
const directive: Matcher = (text, from) => {
  for (let p = text.indexOf(".", from); p >= 0; p = text.indexOf(".", p + 1)) {
    if (!afterNonWord(text, from, p)) continue;
    let e = p + 1;
    if (e < text.length && isDigit(text.charCodeAt(e))) continue;
    while (e < text.length && (isWord(text.charCodeAt(e)) || text.charCodeAt(e) === DASH)) e++;
    if (e > p + 1) return { index: p, length: e - p };
  }
  return null;
};

const MODIFIERS = [
  "abstract",
  "annotation",
  "bridge",
  "constructor",
  "enum",
  "final",
  "interface",
  "private",
  "protected",
  "public",
  "runtime",
  "static",
  "synthetic",
  "system",
  "transient",
];

/**
 * `(^|[^\w.-])(?:WORDS)(?![\w.-])` for words that start with an ASCII letter: no word is the
 * start of another, so at most one fits at a position.
 */
function wordsAfterNonWord(list: readonly string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  return (text, from) => {
    for (let p = from === 0 ? 0 : from + 1; p < text.length; p++) {
      const candidates = byFirst[text.charCodeAt(p)];
      if (!candidates || !afterNonWord(text, from, p)) continue;
      for (const w of candidates) {
        if (text.startsWith(w, p) && !isWordDotDash(at(text, p + w.length)))
          return { index: p, length: w.length };
      }
    }
    return null;
  };
}

/** `(^|[^\w.-])(?:\w+|<[\w$-]+>)(?=\()`: either run only counts at its longest. */
const fn: Matcher = (text, from) => {
  for (let p = from === 0 ? 0 : from + 1; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (c === 0x3c) {
      if (!afterNonWord(text, from, p)) continue;
      let e = p + 1;
      while (e < text.length && (isWordDollar(text.charCodeAt(e)) || text.charCodeAt(e) === DASH))
        e++;
      if (e > p + 1 && at(text, e) === 0x3e && at(text, e + 1) === LPAREN)
        return { index: p, length: e + 1 - p };
    } else if (isWord(c)) {
      const ok = afterNonWord(text, from, p);
      let e = p + 1;
      while (e < text.length && isWord(text.charCodeAt(e))) e++;
      if (ok && at(text, e) === LPAREN) return { index: p, length: e - p };
      p = e - 1;
    }
  }
  return null;
};

/** `[\w$]+(?=:)`: a run only ends at `:` at its longest, and every start in it ends there. */
const field: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (!isWordDollar(text.charCodeAt(p))) continue;
    let e = p + 1;
    while (e < text.length && isWordDollar(text.charCodeAt(e))) e++;
    if (at(text, e) === COLON) return { index: p, length: e - p };
    p = e;
  }
  return null;
};

/** `(^|[^\w.-])[vp]\d(?![\w.-])` */
const register: Matcher = (text, from) => {
  for (let p = from === 0 ? 0 : from + 1; p + 1 < text.length; p++) {
    const c = text.charCodeAt(p);
    if (
      (c === 0x76 || c === 0x70) &&
      isDigit(text.charCodeAt(p + 1)) &&
      !isWordDotDash(at(text, p + 2)) &&
      afterNonWord(text, from, p)
    )
      return { index: p, length: 2 };
  }
  return null;
};

/** `[dflst]?(?![\w.-])` (`i`) at `e`: the end, or -1. */
function suffixEnd(text: string, e: number): number {
  const c = lower(at(text, e));
  if (
    (c === 0x64 || c === 0x66 || c === 0x6c || c === 0x73 || c === 0x74) &&
    !isWordDotDash(at(text, e + 1))
  )
    return e + 1;
  return isWordDotDash(at(text, e)) ? -1 : e;
}

/** The end of the run of `isIn` characters at `i`. */
function run(text: string, i: number, isIn: (c: number) => boolean): number {
  while (i < text.length && isIn(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?:<letter>[+-]?<digits>+)?` then the suffix, at `e` (`i`): the end, or -1. The exponent is
 * tried first with its sign, its digits longest first, then without it.
 */
function exponentThenSuffix(
  text: string,
  e: number,
  letter: number,
  isIn: (c: number) => boolean,
): number {
  if (lower(at(text, e)) === letter) {
    let k = e + 1;
    const sign = at(text, k);
    if (sign === 0x2b || sign === DASH) k++;
    // without the sign, the digits would have to start at the sign
    const r = run(text, k, isIn);
    for (let x = r; x > k; x--) {
      const s = suffixEnd(text, x);
      if (s >= 0) return s;
    }
  }
  return suffixEnd(text, e);
}

/**
 * `<digits>+(?:\.<digits>*)?|\.<digits>+`, then the exponent and the suffix, at `q`: every way
 * the regex tries, in its order (runs longest first, optional parts taken first).
 */
function mantissaThenRest(
  text: string,
  q: number,
  isIn: (c: number) => boolean,
  letter: number,
): number {
  const r = run(text, q, isIn);
  for (let e1 = r; e1 > q; e1--) {
    if (at(text, e1) === DOT) {
      const r2 = run(text, e1 + 1, isIn);
      for (let e2 = r2; e2 > e1; e2--) {
        const s = exponentThenSuffix(text, e2, letter, isIn);
        if (s >= 0) return s;
      }
    }
    const s = exponentThenSuffix(text, e1, letter, isIn);
    if (s >= 0) return s;
  }
  if (at(text, q) === DOT) {
    const r2 = run(text, q + 1, isIn);
    for (let e2 = r2; e2 > q + 1; e2--) {
      const s = exponentThenSuffix(text, e2, letter, isIn);
      if (s >= 0) return s;
    }
  }
  return -1;
}

/** Whether `text` has `word` (lower case) at `i`, ignoring ASCII case. */
function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/**
 * `number`'s core at `p` (`i`):
 * `-?(?:NAN|INFINITY|0x(?:[\dA-F]+(?:\.[\dA-F]*)?|\.[\dA-F]+)(?:p[+-]?[\dA-F]+)?|(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?)[dflst]?(?![\w.-])`:
 * the end, or -1. Without the `-`, no alternative could start at a `-`.
 */
function numberEnd(text: string, p: number): number {
  const q = at(text, p) === DASH ? p + 1 : p;
  if (startsWithI(text, "nan", q)) {
    const s = suffixEnd(text, q + 3);
    if (s >= 0) return s;
  }
  if (startsWithI(text, "infinity", q)) {
    const s = suffixEnd(text, q + 8);
    if (s >= 0) return s;
  }
  if (at(text, q) === 0x30 && lower(at(text, q + 1)) === 0x78) {
    const s = mantissaThenRest(text, q + 2, isHex, 0x70);
    if (s >= 0) return s;
  }
  return mantissaThenRest(text, q, isDigit, 0x65);
}

/** `(^|[^/\w.-])` + the core: a number can start with `-`, a digit, `.`, `n` or `i`. */
const number: Matcher = (text, from) => {
  for (let p = from === 0 ? 0 : from + 1; p < text.length; p++) {
    const c = text.charCodeAt(p);
    if (!(c === DASH || c === DOT || isDigit(c) || lower(c) === 0x6e || lower(c) === 0x69))
      continue;
    if (p === 0 ? from !== 0 : p - 1 < from) continue;
    if (p > 0) {
      const b = text.charCodeAt(p - 1);
      if (b === SLASH || isWordDotDash(b)) continue;
    }
    const e = numberEnd(text, p);
    if (e >= 0) return { index: p, length: e - p };
  }
  return null;
};

/** `(:)\w+` */
const label: Matcher = (text, from) => {
  for (let i = text.indexOf(":", from); i >= 0; i = text.indexOf(":", i + 1)) {
    const e = run(text, i + 1, isWord);
    if (e > i + 1) return { index: i + 1, length: e - i - 1 };
  }
  return null;
};

/** `->|\.\.|[\[=]` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x5b || c === 0x3d) return { index: i, length: 1 };
    const d = at(text, i + 1);
    if ((c === DASH && d === 0x3e) || (c === DOT && d === DOT)) return { index: i, length: 2 };
  }
  return null;
};

export const smali: Grammar = {
  comment: { match: comment },
  string: { match: string, greedy: true },
  "class-name": {
    match: className,
    inside: {
      "class-name": { match: innerClassName },
      namespace: { match: namespace, inside: { punctuation: { match: literal("/") } } },
      builtin: { match: builtinL },
    },
  },
  builtin: [{ match: builtinAfterPunctuation }, { match: builtinAfterColon }],
  keyword: [{ match: endKeyword }, { match: directive }, { match: wordsAfterNonWord(MODIFIERS) }],
  function: { match: fn },
  field: { match: field, alias: "variable" },
  register: { match: register, alias: "variable" },
  boolean: { match: wordsAfterNonWord(["false", "true"]) },
  number: { match: number },
  label: { match: label, alias: "property" },
  operator: { match: operator },
  punctuation: { match: oneOf("{}(),;:") },
};

export const definition: LanguageDefinition = { prism: "smali", grammar: smali };
