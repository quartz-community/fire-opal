// BrightScript as Obsidian has it: prism-brightscript.js (no other component changes it, no hook).
// Token types in Obsidian's order. A directive's expression is BrightScript again.
import { at, isDigit, isLineStart, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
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

const isBlank = (c: number) => c === 0x20 || c === 0x09;

/** The end of `[\t ]*` at `i`. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `\w*` at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:\brem|').*` (i flag): `rem` needs a `\b` before it only (`remark` is a comment). */
const comment: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (
      c === 0x27 ||
      (lower(c) === 0x72 && !isWord(at(text, s - 1)) && startsWithI(text, "rem", s))
    )
      return { index: s, length: nextLineEnd(text, s + 1) - s };
  }
  return null;
};

/**
 * The directive at `i` (after its `#`): `const|else(?:[\t ]+if)?|end[\t ]+if|error|if`, its end
 * or -1. `fold`: ignoring ASCII case (the `i` flag).
 */
function directiveEnd(text: string, i: number, fold: boolean): number {
  const has = (w: string, k: number) => (fold ? startsWithI(text, w, k) : text.startsWith(w, k));
  if (has("const", i)) return i + 5;
  if (has("else", i)) {
    const k = blanksEnd(text, i + 4);
    return k > i + 4 && has("if", k) ? k + 2 : i + 4;
  }
  if (has("end", i)) {
    const k = blanksEnd(text, i + 3);
    return k > i + 3 && has("if", k) ? k + 2 : -1;
  }
  if (has("error", i)) return i + 5;
  if (has("if", i)) return i + 2;
  return -1;
}

/**
 * `(^[\t ]*)#(?:const|else(?:[\t ]+if)?|end[\t ]+if|error|if).*` (i and m flags): a `#` with
 * only tabs and spaces between it and a line's start, the directive, the rest of the line.
 */
const directiveStatement: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    let s = q;
    while (s > from && isBlank(text.charCodeAt(s - 1))) s--;
    if (!isLineStart(text, s) || directiveEnd(text, q + 1, true) < 0) continue;
    return { index: q, length: nextLineEnd(text, q + 1) - q };
  }
  return null;
};

/** `(^#error).+` (no flags): the message after a directive `#error`. */
const errorMessage: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#error")) return null;
  const end = nextLineEnd(text, 6);
  return end > 6 ? { index: 6, length: end - 6 } : null;
};

/** `^#(?:const|else(?:[\t ]+if)?|end[\t ]+if|error|if)` (no flags: case matters). */
const directive: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== 0x23) return null;
  const end = directiveEnd(text, 1, false);
  return end < 0 ? null : { index: 0, length: end };
};

/** `[\s\S]+` */
const expression: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/**
 * The end of `"(?:[^"\r\n]|"")*"(?!")` at the quote `q`, or -1. The loop takes doubled quotes,
 * so it stops at a single `"` (which closes, and has no `"` after it), a `\r`, a `\n` or the end.
 * Giving iterations back never helps: closing on a doubled quote's first half fails `(?!")`.
 * Where a scan ends doesn't depend on where it started (memoized).
 */
function stringEnd(text: string, q: number): number {
  const n = text.length;
  return memoized(memo(text, "brightscript-string"), q + 1, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === 0x22) return k + 1 < n && text.charCodeAt(k + 1) === 0x22 ? k + 2 : { done: k + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return k + 1;
  });
}

/** `"(?:[^"\r\n]|"")*"(?!")` (greedy) */
const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const PROPERTY_BEFORE = ["\n", "\r", "{", ","];

/**
 * `([\r\n{,][\t ]*)(?:(?!\d)\w+|"(?:[^"\r\n]|"")*"(?!"))(?=[ \t]*:)` (greedy): a name or a
 * string after one of `\r\n{,` and tabs or spaces, followed by tabs or spaces and a `:`. The
 * lookbehind's character decides where the match starts (one name or string after each), so
 * they are tried in order.
 */
const property: Matcher = (text, from) => {
  if (nextOccurrence(text, ":", from) < 0) return null;
  const n = text.length;
  // the next occurrence of each lookbehind character from `p` on
  const next = PROPERTY_BEFORE.map(() => -2);
  for (let p = from; ; p++) {
    let best = -1;
    for (let j = 0; j < next.length; j++) {
      if (next[j]! !== -1 && next[j]! < p) next[j] = nextOccurrence(text, PROPERTY_BEFORE[j]!, p);
      const o = next[j]!;
      if (o >= 0 && (best < 0 || o < best)) best = o;
    }
    if (best < 0) return null;
    p = best;
    const c = blanksEnd(text, p + 1);
    if (c >= n) return null;
    const first = text.charCodeAt(c);
    let end = -1;
    if (first === 0x22) end = stringEnd(text, c);
    else if (isWord(first) && !isDigit(first)) end = wordEnd(text, c);
    if (end >= 0 && text.charCodeAt(blanksEnd(text, end)) === 0x3a)
      return { index: c, length: end - c };
  }
};

/** `(\bAs[\t ]+)\w+` (i flag) */
const className: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s + 3 < n; s++) {
    if (lower(text.charCodeAt(s)) !== 0x61 || lower(text.charCodeAt(s + 1)) !== 0x73) continue;
    if (isWord(at(text, s - 1))) continue;
    const w = blanksEnd(text, s + 2);
    if (w === s + 2) continue;
    const e = wordEnd(text, w);
    if (e > w) return { index: w, length: e - w };
  }
  return null;
};

/** `\b(?:…)\b` (i flag) over `list`: a whole word (ASCII only) equal to one of them. */
function wordsI(list: readonly string[]): Matcher {
  const set = new Set(list);
  let min = Infinity;
  let max = 0;
  for (const w of list) {
    min = Math.min(min, w.length);
    max = Math.max(max, w.length);
  }
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i + 1);
      // a word's start: `\b` holds only there
      if (!isWord(at(text, i - 1)) && e - i >= min && e - i <= max) {
        if (set.has(text.slice(i, e).toLowerCase())) return { index: i, length: e - i };
      }
      i = e;
    }
    return null;
  };
}

const KEYWORDS = [
  "as",
  "dim",
  "each",
  "else",
  "elseif",
  "end",
  "exit",
  "for",
  "function",
  "goto",
  "if",
  "in",
  "print",
  "return",
  "step",
  "stop",
  "sub",
  "then",
  "to",
  "while",
];

/** `\b(?!\d)\w+(?=[\t ]*\()` */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const e = wordEnd(text, i + 1);
    if (!isDigit(c) && !isWord(at(text, i - 1)) && at(text, blanksEnd(text, e)) === 0x28)
      return { index: i, length: e - i };
    i = e;
  }
  return null;
};

/** The end of `\d+` at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** The end of `[ed][+-]\d+` (i flag) at `i`, or -1. */
function exponentEnd(text: string, i: number): number {
  const e = lower(at(text, i));
  if (e !== 0x65 && e !== 0x64) return -1;
  const sign = at(text, i + 1);
  if ((sign !== 0x2b && sign !== 0x2d) || !isDigit(at(text, i + 2))) return -1;
  return digitsEnd(text, i + 3);
}

/**
 * The end of `\d+(?:\.\d+)?(?:[ed][+-]\d+)?\b` at the digit `s` (no word character before it),
 * or -1: the regex backs off from fraction and exponent to the first choice a `\b` follows.
 */
function decimalEnd(text: string, s: number): number {
  const d = digitsEnd(text, s + 1);
  const ends = (k: number) => k >= 0 && !isWord(at(text, k));
  if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
    const f = digitsEnd(text, d + 2);
    const x = exponentEnd(text, f);
    if (ends(x)) return x;
    if (ends(f)) return f;
  }
  const x = exponentEnd(text, d);
  if (ends(x)) return x;
  return ends(d) ? d : -1;
}

const isHex = (c: number) => isDigit(c) || (lower(c) >= 0x61 && lower(c) <= 0x66);

/** `(?:\b\d+(?:\.\d+)?(?:[ed][+-]\d+)?|&h[a-f\d]+)\b[%&!#]?` (i flag) */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let end = -1;
    if (isDigit(c)) {
      if (!isWord(at(text, s - 1))) end = decimalEnd(text, s);
    } else if (c === 0x26 && lower(at(text, s + 1)) === 0x68) {
      let k = s + 2;
      while (k < n && isHex(text.charCodeAt(k))) k++;
      if (k > s + 2 && !isWord(at(text, k))) end = k;
    }
    if (end < 0) continue;
    const suffix = at(text, end);
    if (suffix === 0x25 || suffix === 0x26 || suffix === 0x21 || suffix === 0x23) end++;
    return { index: s, length: end - s };
  }
  return null;
};

const WORD_OPERATORS = new Set(["and", "mod", "not", "or"]);

/** `--|\+\+|>>=?|<<=?|<>|[-+*\/\\<>]=?|[:^=?]|\b(?:and|mod|not|or)\b` (i flag) */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const d = at(text, s + 1);
    let length = 0;
    switch (c) {
      case 0x2d: // -
      case 0x2b: // +
        length = d === c || d === 0x3d ? 2 : 1;
        break;
      case 0x3e: // >
        length = d === 0x3e ? (at(text, s + 2) === 0x3d ? 3 : 2) : d === 0x3d ? 2 : 1;
        break;
      case 0x3c: // <
        if (d === 0x3c) length = at(text, s + 2) === 0x3d ? 3 : 2;
        else length = d === 0x3e || d === 0x3d ? 2 : 1;
        break;
      case 0x2a: // *
      case 0x2f: // /
      case 0x5c: // \
        length = d === 0x3d ? 2 : 1;
        break;
      case 0x3a: // :
      case 0x5e: // ^
      case 0x3d: // =
      case 0x3f: // ?
        length = 1;
        break;
      default:
        if (isWord(c)) {
          const e = wordEnd(text, s + 1);
          if (
            !isWord(at(text, s - 1)) &&
            e - s <= 3 &&
            WORD_OPERATORS.has(text.slice(s, e).toLowerCase())
          )
            return { index: s, length: e - s };
          s = e - 1;
        }
    }
    if (length) return { index: s, length };
  }
  return null;
};

/** The language's grammar, with `directiveStatement` (or a variant) as its directive matcher. */
function grammarWith(directiveMatch: Matcher): Grammar {
  const expressionPattern: Pattern = { match: expression };
  const g: Grammar = {
    comment: { match: comment },
    "directive-statement": {
      match: directiveMatch,
      alias: "property",
      inside: {
        "error-message": { match: errorMessage },
        directive: { match: directive, alias: "keyword" },
        expression: expressionPattern,
      },
    },
    property: { match: property, greedy: true },
    string: { match: string, greedy: true },
    "class-name": { match: className },
    keyword: { match: wordsI(KEYWORDS) },
    boolean: { match: wordsI(["false", "true"]) },
    function: { match: fn },
    number: { match: number },
    operator: { match: operator },
    punctuation: { match: oneOf(".,;()[]{}") },
    constant: { match: wordsI(["line_num"]) },
  };
  // the expression after a directive is BrightScript again
  expressionPattern.inside = g;
  return g;
}

/**
 * The grammar as Prism has it, each matcher exactly its regex: what the parity suite compares.
 * Tokenizing with it doesn't end on a directive in other case (see `brightscript`).
 */
export const brightscriptExact: Grammar = grammarWith(directiveStatement);

/**
 * The most directive statements nested in each other that we tokenize: their tokens would nest
 * twice as deep, past the rehype plugin's `MAX_DEPTH` (1,000), and Prism overflows its stack at
 * about 940 to 1,250 of them.
 */
const MAX_NESTED = 500;

/**
 * Whether Prism overflows its stack on the directive statement at `q` (a `#` and a directive in
 * any case): Prism tokenizes its inside as soon as it finds it, and the statements nested in it.
 * A directive whose case Prism's inner `directive` (no `i` flag) doesn't match (`#IF x`,
 * `#End If`) leaves the whole statement to `expression`, which is BrightScript again: the
 * statement is found again inside itself, without end. Otherwise (no `#error`, which the
 * `error-message` and `directive` take whole) `expression` is the rest after the directive,
 * where `comment` and then `directive-statement` run first (before any greedy pattern):
 * a statement is nested if the rest starts with tabs or spaces, a `#` and a directive (no
 * comment can start before them: a comment starts with `'`, or with `rem` at the rest's start,
 * none of which those are), and the check goes on with it. Prism overflows too where they nest
 * deep enough (`MAX_NESTED`).
 */
function overflows(text: string, q: number): boolean {
  for (let nested = 1; nested <= MAX_NESTED; nested++) {
    if (text.startsWith("#error", q)) return false;
    const d = directiveEnd(text, q + 1, false);
    if (d < 0) return true;
    const s = blanksEnd(text, d);
    if (at(text, s) !== 0x23 || directiveEnd(text, s + 1, true) < 0) return false;
    q = s;
  }
  return true;
}

/**
 * Prism overflows on a statement it finds even when a greedy string or property swallows it later
 * (`"a` U+2028 `#if #IF"`: U+2028 is a line start for `^` but a string character), while our
 * engine tokenizes insides only for the tokens that are left. The grammar we tokenize with
 * throws Prism's RangeError where Prism's directive pattern finds such a statement (`overflows`;
 * the rehype plugin then leaves the block as text, as Obsidian has it): its directive matcher is
 * `directiveStatement` plus that check, and otherwise it is `brightscriptExact`.
 */
export const brightscript: Grammar = grammarWith((text, from) => {
  const m: Match | null = directiveStatement(text, from);
  if (m && overflows(text, m.index))
    throw new RangeError("Maximum call stack size exceeded (as Prism: a directive it can't end)");
  return m;
});

export const definition: LanguageDefinition = { prism: "brightscript", grammar: brightscript };
