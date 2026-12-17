// Hoon as Obsidian has it: prism-hoon.js (no other component changes it, no hook). Token types
// in Obsidian's order. `comment` and `string` are greedy; the rest run on the text between tokens.
import { isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DOT = 0x2e;
const DASH = 0x2d;
const PLUS = 0x2b;
const SPACE = 0x20;
const AT = 0x40;
const STAR = 0x2a;

/** `[a-z]` (no i flag) */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[a-z0-9]` (no i flag) */
const isLowerAlnum = (c: number) => isLower(c) || (c >= 0x30 && c <= 0x39);
/** `[a-z0-9]` with the i flag (without u: ASCII letters only fold onto each other) */
const isAlnumI = (c: number) => isLowerAlnum(c) || (c >= 0x41 && c <= 0x5a);

/** `::.*` (greedy: the first `::`, by lookup) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "::", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 2) - s };
};

/**
 * Where `(?:[^Q\\]|\\.)*Q` from `k` closes: the position after the `Q`, or -1 (a backslash
 * before a line terminator or at the end, or no `Q`). Units have no choices and none starts with
 * `Q`, so the first `Q` they reach closes the quote; a backslash only `\\.` takes, so one before
 * a line terminator ends every way. So: the next `Q` closes unless a backslash comes first, which
 * skips the character after it. Both are found by lookup, one step per backslash; where the
 * steps end doesn't depend on where they started: remembered per step from the first backslash
 * on (a chain of escapes without a closing quote, `"\\"\\"\\…`, is walked once, not once per
 * quote in it), one memo per quote kind.
 */
function quoteEnd(text: string, k: number, quote: string, name: string): number {
  // the first step needs no memo: a quote before any backslash (most strings) closes there
  const q0 = nextOccurrence(text, quote, k);
  const b0 = nextOccurrence(text, "\\", k);
  if (b0 < 0 || (q0 >= 0 && q0 < b0)) return q0 < 0 ? -1 : q0 + 1;
  // nor one whose first escape fails (a backslash before a line terminator or at the end)
  if (b0 + 1 >= text.length || isLineTerminator(text.charCodeAt(b0 + 1))) return -1;
  // escapes: looked up from the first one on (an escape chain is shared by every quote in it)
  const m = memo(text, name)();
  const path: number[] = [];
  let p = k;
  let result: number;
  for (;;) {
    const known = m?.get(p);
    if (known !== undefined) {
      result = known;
      break;
    }
    path.push(p);
    const q = nextOccurrence(text, quote, p);
    const b = nextOccurrence(text, "\\", p);
    if (b < 0 || (q >= 0 && q < b)) {
      result = q < 0 ? -1 : q + 1;
      break;
    }
    if (b + 1 >= text.length || isLineTerminator(text.charCodeAt(b + 1))) {
      result = -1;
      break;
    }
    p = b + 2;
  }
  if (m) for (const x of path) m.set(x, result);
  return result;
}

/** `"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'` (greedy: quotes found by lookup) */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    if (sq < 0 || (dq >= 0 && dq < sq)) {
      const end = quoteEnd(text, dq + 1, '"', "hoon-double");
      if (end >= 0) return { index: dq, length: end - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const end = quoteEnd(text, sq + 1, "'", "hoon-single");
      if (end >= 0) return { index: sq, length: end - sq };
      sq = nextOccurrence(text, "'", sq + 1);
    }
  }
  return null;
};

/** `%(?:\.[ny]|[\w-]+)` */
const constant: Matcher = (text, from) => {
  for (let s = text.indexOf("%", from); s >= 0; s = text.indexOf("%", s + 1)) {
    const c = s + 1 < text.length ? text.charCodeAt(s + 1) : -1;
    if (c === DOT) {
      const d = s + 2 < text.length ? text.charCodeAt(s + 2) : -1;
      if (d === 0x6e || d === 0x79) return { index: s, length: 3 };
      continue;
    }
    let e = s + 1;
    while (e < text.length) {
      const d = text.charCodeAt(e);
      if (isWord(d) || d === DASH) e++;
      else break;
    }
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * The end of `(?:[a-zA-Z0-9-]*[a-zA-Z0-9])?` (or without upper case) at `i`: the longest run,
 * given back to its last alphanumeric character (`i` when it has none).
 */
function nameEnd(text: string, i: number, alnum: (c: number) => boolean): number {
  let e = i;
  let last = i;
  while (e < text.length) {
    const c = text.charCodeAt(e);
    if (alnum(c)) last = ++e;
    else if (c === DASH) e++;
    else break;
  }
  return last;
}

/** `@(?:[a-z0-9-]*[a-z0-9])?|\*` (i flag) */
const className: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === STAR) return { index: s, length: 1 };
    if (c === AT) return { index: s, length: nameEnd(text, s + 1, isAlnumI) - s };
  }
  return null;
};

/** `(?:\+[-+] {2})?(?:[a-z](?:[a-z0-9-]*[a-z0-9])?)` */
const fn: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isLower(c)) return { index: s, length: nameEnd(text, s + 1, isLowerAlnum) - s };
    if (
      c === PLUS &&
      s + 4 < text.length &&
      (text.charCodeAt(s + 1) === DASH || text.charCodeAt(s + 1) === PLUS) &&
      text.charCodeAt(s + 2) === SPACE &&
      text.charCodeAt(s + 3) === SPACE &&
      isLower(text.charCodeAt(s + 4))
    )
      return { index: s, length: nameEnd(text, s + 5, isLowerAlnum) - s };
  }
  return null;
};

// keyword's alternatives: the second characters each first character takes (all are two long)
const KEYWORD_PAIRS: Record<string, string> = {
  ".": "^+*=?",
  "!": "><:.=?!",
  "=": ">|:,.-^<+;/~*?=",
  "?": ">|:.-^<+&~=@!",
  "|": "$_%:.-^~*=@?",
  "+": "|$+*",
  ":": "_-^+~*",
  "%": "_:.-^+~*=",
  "^": "|:.-+&~*=?",
  $: "|_%:<>-^&~@=?",
  ";": ":<+;/~*=",
  "~": ">|$_%<+/&=?!",
  "-": "-",
};
/** By first and second character (both ASCII): 1 where the pair is a keyword. */
const KEYWORD_TABLE = new Uint8Array(128 * 128);
for (const [first, seconds] of Object.entries(KEYWORD_PAIRS)) {
  for (const ch of seconds) KEYWORD_TABLE[first.charCodeAt(0) * 128 + ch.charCodeAt(0)] = 1;
}
/** First characters of keywords. */
const KEYWORD_FIRST = new Uint8Array(128);
for (const first of Object.keys(KEYWORD_PAIRS)) KEYWORD_FIRST[first.charCodeAt(0)] = 1;

/** `\.[\^\+\*=\?]|![><:\.=\?!]|…|--|==`: two runic characters */
const keyword: Matcher = (text, from) => {
  const n = text.length - 1;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c >= 128 || !KEYWORD_FIRST[c]) continue;
    const d = text.charCodeAt(s + 1);
    if (d < 128 && KEYWORD_TABLE[c * 128 + d]) return { index: s, length: 2 };
  }
  return null;
};

export const hoon: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  constant: { match: constant },
  "class-name": { match: className },
  function: { match: fn },
  keyword: { match: keyword },
};

export const definition: LanguageDefinition = { prism: "hoon", grammar: hoon };
