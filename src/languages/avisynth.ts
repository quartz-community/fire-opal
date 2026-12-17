// AviSynth as Obsidian has it: prism-avisynth.js (nothing changes it, no hook). Token types in
// Obsidian's order. The comments and strings are greedy; everything else runs on the text
// between the tokens before it.
import { at, isDigit, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { AVISYNTH_BUILTINS } from "./avisynth-words";

const BACKSLASH = 0x5c;
const QUOTE = 0x22;
const STAR = 0x2a;
const OPEN_BRACKET = 0x5b;
const CLOSE_BRACKET = 0x5d;
const LF = 0x0a;
const CR = 0x0d;

/** The end of the run of word characters (`\w`) at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters onto each other). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

/**
 * A word list followed by `\b` on both sides, ignoring ASCII case (`i` without `u`) or not:
 * every word is all word characters, so the regex matches at a word start exactly when the whole
 * run of `\w` there is one of them (a run of `\w` is ASCII, so `toLowerCase` folds exactly what
 * the regex folds). `isOneOf(text, i, end)` says whether `text[i, end)` is one.
 */
function wordSet(list: readonly string[], ignoreCase: boolean) {
  const set = new Set(ignoreCase ? list.map((w) => w.toLowerCase()) : list);
  let shortest = Infinity;
  let longest = 0;
  for (const w of set) {
    shortest = Math.min(shortest, w.length);
    longest = Math.max(longest, w.length);
  }
  return (text: string, i: number, end: number): boolean => {
    const n = end - i;
    if (n < shortest || n > longest) return false;
    const w = text.slice(i, end);
    return set.has(ignoreCase ? w.toLowerCase() : w);
  };
}

/**
 * `\b(?:list)\b`: the first word start from `from` on whose whole run of `\w` `isOneOf` accepts
 * (a word start: `\b` before a word character).
 */
function wholeWords(isOneOf: (text: string, i: number, end: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i);
      if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && isOneOf(text, i, e))
        return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

const TYPES = ["bool", "clip", "float", "int", "string", "val"];
const isType = wordSet(TYPES, true);

// --- comment ---------------------------------------------------------------------------------

/**
 * The end of a nested `[*` body at `k` (inside the outer one): `(?:[^\[*]|\[(?!\*)|\*(?!\]))*\*\]`
 * — the position after its `*]`, or -1 (a `[*` inside, which no unit takes, or the end of the
 * text). Units have no choices and none can end where `*]` starts (`\*(?!\])`), so giving units
 * back never helps. Where it ends doesn't depend on where it started: memoized.
 */
function innerBlockEnd(text: string, k: number): number {
  return memoized(memo(text, "avisynth-block-inner"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    const d = at(text, j + 1);
    if (c === STAR && d === CLOSE_BRACKET) return { done: j + 2 };
    if (c === OPEN_BRACKET && d === STAR) return { done: -1 };
    return j + 1;
  });
}

/**
 * The end of a `[* … *]` comment whose body starts at `k`: the outer loop takes `[^\[*]`,
 * `\[(?!\*)`, `\*(?!\])` or a nested `[* … *]`, then `\*\]`. The first `*]` outside a nested
 * comment closes it; a nested one without its `*]` (another `[*` first, or the end) fails it
 * (nothing else takes a `[*`, and no unit given back starts a `*]`). Memoized like the nested one.
 */
function blockEnd(text: string, k: number): number {
  return memoized(memo(text, "avisynth-block"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    const d = at(text, j + 1);
    if (c === STAR && d === CLOSE_BRACKET) return { done: j + 2 };
    if (c === OPEN_BRACKET && d === STAR) {
      const e = innerBlockEnd(text, j + 2);
      return e < 0 ? { done: -1 } : e;
    }
    return j + 1;
  });
}

/**
 * `(^|[^X])` before an opener at `q`: the opener at the start of the text (`^`, only from 0),
 * or after a character `allowed` accepts that is at `from` or later.
 */
function lookbehindHolds(
  text: string,
  q: number,
  from: number,
  allowed: (c: number) => boolean,
): boolean {
  if (q === 0) return from === 0;
  return q - 1 >= from && allowed(text.charCodeAt(q - 1));
}

const notBackslash = (c: number) => c !== BACKSLASH;
const notBackslashOrDollar = (c: number) => c !== BACKSLASH && c !== 0x24;

/**
 * `(^|[^\\])\[\*(?:[^\[*]|\[(?!\*)|\*(?!\])|\[\*(?:…)*\*\])*\*\]`: the first `[*` (not after a
 * backslash) that starts a closed comment, one level of nesting.
 */
const blockComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "[*", from); q >= 0; q = nextOccurrence(text, "[*", q + 1)) {
    if (!lookbehindHolds(text, q, from, notBackslash)) continue;
    const e = blockEnd(text, q + 2);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `(^|[^\\])\/\*[\s\S]*?(?:\*\/|$)`: to the first `*\/`, or the end of the text (no `m`). */
const cComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "/*", from); q >= 0; q = nextOccurrence(text, "/*", q + 1)) {
    if (!lookbehindHolds(text, q, from, notBackslash)) continue;
    const close = nextBlockClose(text, q + 2);
    return { index: q, length: (close < 0 ? text.length : close + 2) - q };
  }
  return null;
};

/** `(^|[^\\$])#.*` */
const lineComment: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (!lookbehindHolds(text, q, from, notBackslashOrDollar)) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

// --- argument, argument-label ----------------------------------------------------------------

/**
 * `\b(?:bool|clip|float|int|string|val)\s+("?)\w+\1` (`i`): a whole word that is a type (`\s+`
 * must follow it), spaces, then a word in quotes or a bare word. `("?)` takes a `"` first; without
 * a `"` right after the word that fails, and nothing given back helps (a `"` or a space where
 * `\w+` would start).
 */
const argument: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && isType(text, i, e)) {
      let k = e;
      while (k < n && isSpace(text.charCodeAt(k))) k++;
      if (k > e) {
        if (text.charCodeAt(k) === QUOTE) {
          const w = wordEnd(text, k + 1);
          if (w > k + 1 && at(text, w) === QUOTE) return { index: i, length: w + 1 - i };
        } else {
          const w = wordEnd(text, k);
          if (w > k) return { index: i, length: w - i };
        }
      }
    }
    i = e;
  }
  return null;
};

/**
 * `([,(][\s\\]*)\w+\s*=(?!=)`: after a `,` or `(` (at `from` or later) and spaces and
 * backslashes, a word, spaces and a `=` not followed by another. No quantifier can give back
 * anything that helps (`\w+` needs a word character after the run, `=` a non-space).
 */
const argumentLabel: Matcher = (text, from) => {
  const n = text.length;
  for (let q = from; q < n; q++) {
    const c = text.charCodeAt(q);
    if (c !== 0x2c && c !== 0x28) continue;
    let k = q + 1;
    while (k < n) {
      const d = text.charCodeAt(k);
      if (d === BACKSLASH || isSpace(d)) k++;
      else break;
    }
    const w = wordEnd(text, k);
    if (w === k) continue;
    let e = w;
    while (e < n && isSpace(text.charCodeAt(e))) e++;
    if (at(text, e) === 0x3d && at(text, e + 1) !== 0x3d) return { index: k, length: e + 1 - k };
  }
  return null;
};

/** `^\w+` */
const leadingWord: Matcher = (text, from) => {
  if (from !== 0) return null;
  const e = wordEnd(text, 0);
  return e > 0 ? { index: 0, length: e } : null;
};

/** `=$` (no `m`: the end of the text) */
const finalEquals: Matcher = (text, from) => {
  const i = text.length - 1;
  return i >= from && text.charCodeAt(i) === 0x3d ? { index: i, length: 1 } : null;
};

// --- string ----------------------------------------------------------------------------------

/**
 * `"""[\s\S]*?"""`: from the first `"""` to the next `"""` after it. Without one, no later
 * `"""` has one either.
 */
const tripleString: Matcher = (text, from) => {
  const q = nextOccurrence(text, '"""', from);
  if (q < 0) return null;
  const close = nextOccurrence(text, '"""', q + 3);
  return close < 0 ? null : { index: q, length: close + 3 - q };
};

/**
 * The end of `"(?:\\(?:\r\n|[\s\S])|[^"\\\r\n])*"` whose body starts at `k`, or -1: a backslash
 * takes the next character (`\r\n` both), a CR or LF or the end fails it, the first `"` closes it.
 * Giving units back can't help (none starts with a `"`; `\` + `\r` instead of `\r\n` leaves a `\n`
 * nothing takes). Memoized: where it ends doesn't depend on where it started.
 */
function quotedEnd(text: string, k: number): number {
  return memoized(memo(text, "avisynth-string"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === QUOTE) return { done: j + 1 };
    if (c === CR || c === LF) return { done: -1 };
    if (c !== BACKSLASH) return j + 1;
    if (j + 1 >= text.length) return { done: -1 };
    return text.charCodeAt(j + 1) === CR && at(text, j + 2) === LF ? j + 3 : j + 2;
  });
}

/** The first `"` that starts a closed string. */
const quotedString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const e = quotedEnd(text, q + 1);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `\b(?:DEFAULT_MT_MODE|(?:MAINSCRIPT|PROGRAM|SCRIPT)DIR|(?:MACHINE|USER)_(?:CLASSIC|PLUS)_PLUGINS)\b` */
const stringConstant = words([
  "DEFAULT_MT_MODE",
  "MAINSCRIPTDIR",
  "PROGRAMDIR",
  "SCRIPTDIR",
  "MACHINE_CLASSIC_PLUGINS",
  "MACHINE_PLUS_PLUGINS",
  "USER_CLASSIC_PLUGINS",
  "USER_PLUS_PLUGINS",
]);

// --- words -----------------------------------------------------------------------------------

/** `\b(?:last)\b` (`i`) */
const variable = wholeWords(wordSet(["last"], true));
/** `\b(?:false|no|true|yes)\b` (`i`) */
const boolean = wholeWords(wordSet(["false", "no", "true", "yes"], true));
/** `\b(?:catch|else|…|__END__)\b` (`i`) */
const keyword = wholeWords(
  wordSet(
    ["catch", "else", "for", "function", "global", "if", "return", "try", "while", "__end__"],
    true,
  ),
);
/** `\bMT_(?:MULTI_INSTANCE|NICE_FILTER|SERIALIZED|SPECIAL_MT)\b` (case matters) */
const constant = words(["MT_MULTI_INSTANCE", "MT_NICE_FILTER", "MT_SERIALIZED", "MT_SPECIAL_MT"]);
/** `\b(?:BUILTINS)\b` (`i`): the expanded list in avisynth-words.ts. */
const builtinFunction = wholeWords(wordSet(AVISYNTH_BUILTINS, true));

/** Whether `\s*\(` holds at `k`. */
function parenFollows(text: string, k: number): boolean {
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return at(text, k) === 0x28;
}

/**
 * `\b(?:bool|clip|float|int|string|val)(?=\s*\()` (`i`): a type as a whole word (the lookahead
 * needs a non-word character after it) followed by `(`.
 */
const typeCast: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (!isWord(text.charCodeAt(i))) continue;
    const e = wordEnd(text, i);
    if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && isType(text, i, e) && parenFollows(text, e))
      return { index: i, length: e - i };
    i = e;
  }
  return null;
};

const isNameStart = (c: number) => (lower(c) >= 0x61 && lower(c) <= 0x7a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*\()|(\.)[a-z_]\w*\b` (`i`): a whole word starting with a letter or `_`
 * followed by `(` (`\w*` given back leaves a word character before the lookahead), or after a `.`
 * (at `from` or later) a word starting with a letter or `_` (`\w*` takes the whole run: `\b`).
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x2e) {
      if (i + 1 < n && isNameStart(text.charCodeAt(i + 1))) {
        const e = wordEnd(text, i + 1);
        return { index: i + 1, length: e - i - 1 };
      }
      continue;
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i);
    if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && isNameStart(c) && parenFollows(text, e))
      return { index: i, length: e - i };
    i = e - 1;
  }
  return null;
};

/**
 * `(^[ \t]*)\\|\\(?=[ \t]*$)` (`m`): a backslash after a line start (at `from` or later) and
 * spaces and tabs, or one followed by spaces and tabs up to a line end.
 */
const lineContinuation: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    if (isLineStart(text, i)) {
      let k = i;
      while (k < n && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
      if (k < n && text.charCodeAt(k) === BACKSLASH) return { index: k, length: 1 };
    }
    if (text.charCodeAt(i) === BACKSLASH) {
      let k = i + 1;
      while (k < n && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
      if (k === n || isLineTerminator(text.charCodeAt(k))) return { index: i, length: 1 };
    }
  }
  return null;
};

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** The end of the run of digits at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\B\$(?:[\da-f]{6}|[\da-f]{8})\b|(?:(?:\b|\B-)\d+(?:\.\d*)?\b|\B\.\d+\b)` (`i`) at `s`.
 * `\d+` only succeeds whole (a digit follows a shorter run: no `\b`, no `.`); `\.\d*` whole when
 * a non-word character follows, else as `.` alone when a word character follows it, else not at
 * all (`1.` is `1`, `1.5x` is `1.`).
 */
function numberAt(text: string, s: number): Match | null {
  const c = text.charCodeAt(s);
  const prevWord = s > 0 && isWord(text.charCodeAt(s - 1));
  if (prevWord) return null; // every alternative needs a non-word character (or nothing) before
  if (c === 0x24) {
    let e = s + 1;
    while (e < s + 9 && e < text.length && isHex(text.charCodeAt(e))) e++;
    const hex = e - s - 1;
    if (hex >= 6 && !isWord(at(text, s + 7))) return { index: s, length: 7 };
    if (hex === 8 && !isWord(at(text, s + 9))) return { index: s, length: 9 };
    return null;
  }
  let d = s;
  if (c === 0x2d) d = s + 1;
  else if (c === 0x2e) {
    const e = digitsEnd(text, s + 1);
    return e > s + 1 && !isWord(at(text, e)) ? { index: s, length: e - s } : null;
  }
  const e = digitsEnd(text, d);
  if (e === d) return null;
  if (at(text, e) === 0x2e) {
    const f = digitsEnd(text, e + 1);
    if (f > e + 1 && !isWord(at(text, f))) return { index: s, length: f - s };
    if (isWord(at(text, e + 1))) return { index: s, length: e + 1 - s };
    return { index: s, length: e - s };
  }
  return isWord(at(text, e)) ? null : { index: s, length: e - s };
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x24 && c !== 0x2d && c !== 0x2e && !isDigit(c)) continue;
    const m = numberAt(text, s);
    if (m) return m;
  }
  return null;
};

/** `\+\+?|[!=<>]=?|&&|\|\||[?:*\/%-]` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    const n = text[s + 1];
    if (c === "+") return { index: s, length: n === "+" ? 2 : 1 };
    if ("!=<>".includes(c)) return { index: s, length: n === "=" ? 2 : 1 };
    if (c === "&" || c === "|") {
      if (n === c) return { index: s, length: 2 };
      continue;
    }
    if ("?:*/%-".includes(c)) return { index: s, length: 1 };
  }
  return null;
};

export const avisynth: Grammar = {
  comment: [
    { match: blockComment, greedy: true },
    { match: cComment, greedy: true },
    { match: lineComment, greedy: true },
  ],
  argument: { match: argument, inside: { keyword: { match: leadingWord } } },
  "argument-label": {
    match: argumentLabel,
    inside: {
      "argument-name": { match: leadingWord, alias: "punctuation" },
      punctuation: { match: finalEquals },
    },
  },
  string: [
    { match: tripleString, greedy: true },
    { match: quotedString, greedy: true, inside: { constant: { match: stringConstant } } },
  ],
  variable: { match: variable },
  boolean: { match: boolean },
  keyword: { match: keyword },
  constant: { match: constant },
  "builtin-function": { match: builtinFunction, alias: "function" },
  "type-cast": { match: typeCast, alias: "keyword" },
  function: { match: fn },
  "line-continuation": { match: lineContinuation, alias: "punctuation" },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: oneOf("{}[]();,.") },
};

export const definition: LanguageDefinition = { prism: "avisynth", grammar: avisynth };
