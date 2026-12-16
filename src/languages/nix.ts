// Nix as Obsidian has it: prism-nix.js (no other component changes it, no hook). Token types in
// Obsidian's order. `comment` and `string` are greedy; a string's `interpolation` (`${…}`) holds
// Nix again.
import { at, isBoundary, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const QUOTE = 0x27; // '
const DQUOTE = 0x22; // "
const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const OPEN = 0x7b; // {
const CLOSE = 0x7d; // }
const SLASH = 0x2f;

/** An end found in the text a fragment is part of, mapped back: past the fragment, no match. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// -------------------------------------------------------------------------------------- comment

/**
 * `\/\*[\s\S]*?\*\/|#.*` (greedy): a block comment closed by the first `*\/` after its `/*`, or a
 * `#` to the line's end. An unclosed `/*` is no match (and neither is any later one).
 */
const comment: Matcher = (text, from) => {
  let block = nextOccurrence(text, "/*", from);
  let hash = nextOccurrence(text, "#", from);
  while (block >= 0 || hash >= 0) {
    if (block >= 0 && (hash < 0 || block < hash)) {
      const close = nextBlockClose(text, block + 2);
      if (close >= 0) return { index: block, length: close + 2 - block };
      block = -1; // no `*/` after this `/*`: none after a later one either
      continue;
    }
    return { index: hash, length: nextLineEnd(text, hash + 1) - hash };
  }
  return null;
};

// --------------------------------------------------------------------------------------- string

/**
 * `"(?:[^"\\]|\\[\s\S])*"` at `q` (a `"`): the end, or -1. No unit starts with a `"`, so the first
 * unescaped `"` closes it; a `\` at the end fails it. Memoized (the scan from a position doesn't
 * depend on where the string started).
 */
function quotedEnd(text: string, q: number): number {
  const n = text.length;
  return memoized(memo(text, "nix-double-quoted"), q + 1, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c === BACKSLASH) return k + 1 >= n ? { done: -1 } : k + 2;
    for (k++; k < n; k++) {
      const d = text.charCodeAt(k);
      if (d === DQUOTE || d === BACKSLASH) break;
    }
    return k;
  });
}

/** Whether `''` at `k` is an escape: `''` followed by `'`, `\` or `${`. The escape's length, or 0. */
function escapeLength(text: string, k: number): number {
  const c = at(text, k + 2);
  if (c === QUOTE || c === BACKSLASH) return 3;
  if (c === DOLLAR && at(text, k + 3) === OPEN) return 4;
  return 0;
}

/**
 * `''(?:(?!'')[\s\S]|''(?:'|\\|\$\{))*''` at `q` (a `''`): the end, or -1. The loop takes any
 * character that doesn't start `''`, and the escapes `'''`, `''\`, `''${`; a `''` without one of
 * those closes the string. Without such a close before the end, the regex gives the last escape
 * back and closes on its `''`; without an escape, no match. Long scans are remembered: a close's
 * end, or the last escape found (as -(position + 2); one before the position it is read at isn't
 * on that reader's way, and the reader keeps its own).
 */
function indentedEnd(text: string, q: number): number {
  const n = text.length;
  const handle = memo(text, "nix-indented");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = q + 2;
  let steps = 0;
  let close = -1;
  let lastEscape = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastEscape = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= n) break;
    if (text.charCodeAt(k) === QUOTE && at(text, k + 1) === QUOTE) {
      const e = escapeLength(text, k);
      if (e === 0) {
        close = k + 2;
        break;
      }
      lastEscape = k;
      k += e;
      continue;
    }
    // to the next `'`
    for (k++; k < n && text.charCodeAt(k) !== QUOTE; k++);
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastEscape + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastEscape >= 0 ? lastEscape + 2 : -1;
}

/** `string` (greedy): the first `"` or `''` that starts a string. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "''", from);
  while (dq >= 0 || sq >= 0) {
    if (dq >= 0 && (sq < 0 || dq < sq)) {
      const end = quotedEnd(text, dq);
      if (end >= 0) return { index: dq, length: end - dq };
      dq = nextOccurrence(text, '"', dq + 1);
    } else {
      const end = indentedEnd(text, sq);
      if (end >= 0) return { index: sq, length: end - sq };
      sq = nextOccurrence(text, "''", sq + 1);
    }
  }
  return null;
};

/**
 * `(?:[^{}]|\{[^}]*\})*\}` at `k` (after a `${`): the end, or -1. A `{` takes everything up to the
 * first `}` after it (a `{` too), or fails the whole; the first `}` outside those closes it. No
 * choices: memoized, on the text this one is a fragment of (see `inFragment`).
 */
function interpolationBodyEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "nix-interpolation"), k + offset, (j) => {
    if (j >= n) return { done: -1 };
    const c = root.charCodeAt(j);
    if (c === CLOSE) return { done: j + 1 };
    if (c === OPEN) {
      const close = nextOccurrence(root, "}", j + 1);
      return close < 0 ? { done: -1 } : close + 1;
    }
    for (j++; j < n; j++) {
      const d = root.charCodeAt(j);
      if (d === OPEN || d === CLOSE) break;
    }
    return j;
  });
  return inFragment(e, offset, text.length);
}

/**
 * `(^|(?:^|(?!'').)[^\\])\$\{(?:[^{}]|\{[^}]*\})*\}` (lookbehind): a `${` at the start, or after
 * one character that isn't `\` at the start, or after two: the first no line terminator and not
 * the start of `''`, the second no `\`. So `\${` and `''${` are no interpolations.
 */
const interpolation: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "${", from === 0 ? 0 : from + 2);
    q >= 0;
    q = nextOccurrence(text, "${", q + 1)
  ) {
    if (q === 1) {
      if (from !== 0 || text.charCodeAt(0) === BACKSLASH) continue;
    } else if (q >= 2) {
      const s = q - 2;
      if (s < from) continue;
      const c = text.charCodeAt(s);
      if (isLineTerminator(c)) continue;
      const d = text.charCodeAt(s + 1);
      if (d === BACKSLASH || (c === QUOTE && d === QUOTE)) continue;
    }
    const end = interpolationBodyEnd(text, q + 2);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------------ url

const URL_CHAR = new Uint8Array(128);
for (const ch of "-+%~/.:#=?&") URL_CHAR[ch.charCodeAt(0)] = 1;

/** `[\w\-+%~\/.:#=?&]` */
function isUrlChar(c: number): boolean {
  return c < 128 && (URL_CHAR[c] === 1 || isWord(c));
}

/** `[\w\-+%~.:#=?&]` (no `/`) */
function isPathChar(c: number): boolean {
  return c !== SLASH && isUrlChar(c);
}

/** The end of `[\w\-+%~\/.:#=?&]*` from `i`. */
function urlCharsEnd(text: string, i: number): number {
  while (i < text.length && isUrlChar(text.charCodeAt(i))) i++;
  return i;
}

const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/**
 * `url[0]`: `\b(?:[a-z]{3,7}:\/\/)[\w\-+%~\/.:#=?&]+`. The letters can't be given back (a `:`
 * must follow them), so they are the whole run of lower-case letters before a `://`, 3 to 7 of
 * them, with a `\b` before.
 */
const schemeUrl: Matcher = (text, from) => {
  for (
    let p = nextOccurrence(text, "://", from + 3);
    p >= 0;
    p = nextOccurrence(text, "://", p + 1)
  ) {
    let s = p;
    while (s > 0 && p - s < 8 && isLower(text.charCodeAt(s - 1))) s--;
    const letters = p - s;
    if (letters < 3 || letters > 7 || s < from || isWord(at(text, s - 1))) continue;
    if (!isUrlChar(at(text, p + 3))) continue;
    return { index: s, length: urlCharsEnd(text, p + 4) - s };
  }
  return null;
};

/**
 * `url[1]`: `([^\/])(?:[\w\-+%~.:#=?&]*(?!\/\/)[\w\-+%~\/.:#=?&])?(?!\/\/)\/[\w\-+%~\/.:#=?&]*`
 * (lookbehind). Worked through the backtracking, it is: one character that isn't `/` (a line
 * break too), then a run of path characters (no `/`, possibly empty), a `/` not followed by
 * another, and URL characters (`/` included). The optional group gives back the run's last
 * character to be its `[…/]` one; a `/` there would need a second `/` after it, which `(?!\/\/)`
 * forbids. The leftmost start is the earliest such character before the run: the one before
 * it, or (a `/` there, or before `from`) the run's own first character.
 */
const pathUrl: Matcher = (text, from) => {
  for (let t = nextOccurrence(text, "/", from + 1); t >= 0; t = nextOccurrence(text, "/", t + 1)) {
    if (at(text, t + 1) === SLASH) continue;
    let k = t - 1;
    while (k >= from && isPathChar(text.charCodeAt(k))) k--;
    let s: number;
    if (k < from) s = from;
    else if (text.charCodeAt(k) !== SLASH) s = k;
    else s = k + 1;
    if (s >= t) continue;
    return { index: s + 1, length: urlCharsEnd(text, t + 1) - s - 1 };
  }
  return null;
};

// ----------------------------------------------------------------------------- everything else

/** `\$(?=\{)` */
const antiquotation: Matcher = (text, from) => {
  const q = nextOccurrence(text, "${", from);
  return q < 0 ? null : { index: q, length: 1 };
};

/** `\b\d+\b`: a run of digits that is a whole word (digits can't be given back to a `\b`). */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      let e = s + 1;
      while (e < n && isDigit(text.charCodeAt(e))) e++;
      if (!isWord(at(text, e))) return { index: s, length: e - s };
    }
    // no `\b` inside the word
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

const keyword = words([
  "assert",
  "builtins",
  "else",
  "if",
  "in",
  "inherit",
  "let",
  "null",
  "or",
  "then",
  "with",
]);

const FUNCTIONS = [
  "abort",
  "add",
  "all",
  "any",
  "attrNames",
  "attrValues",
  "baseNameOf",
  "compareVersions",
  "concatLists",
  "currentSystem",
  "deepSeq",
  "derivation",
  "dirOf",
  "div",
  "elemAt",
  "elem",
  "fetchTarball",
  "fetchurl",
  "filterSource",
  "filter",
  "fromJSON",
  "genList",
  "getAttr",
  "getEnv",
  "hasAttr",
  "hashString",
  "head",
  "import",
  "intersectAttrs",
  "isAttrs",
  "isBool",
  "isFunction",
  "isInt",
  "isList",
  "isNull",
  "isString",
  "length",
  "lessThan",
  "listToAttrs",
  "map",
  "mul",
  "parseDrvName",
  "pathExists",
  "readDir",
  "readFile",
  "removeAttrs",
  "replaceStrings",
  "seq",
  "sort",
  "stringLength",
  "substring",
  "sub",
  "tail",
  "throw",
  "toFile",
  "toJSON",
  "toPath",
  "toString",
  "toXML",
  "trace",
  "typeOf",
];

/** The names by first character, in the regex's order. */
const FUNCTIONS_BY_FIRST: Array<string[] | undefined> = [];
for (const f of FUNCTIONS) (FUNCTIONS_BY_FIRST[f.charCodeAt(0)] ??= []).push(f);

/** `\bfoldl'\B` at `s`: `'` is no word character, so `\B` after it wants no word character. */
function foldlAt(text: string, s: number): boolean {
  return text.startsWith("foldl'", s) && isBoundary(text, s) && !isWord(at(text, s + 6));
}

/**
 * `\b(?:abort|…|typeOf)\b|\bfoldl'\B`: at each word start the names first, then `foldl'` (a name
 * never matches where `foldl'` does: `foldl` is none). One pass over the words: a search for
 * each alternative to the end of the text would make every match cost the rest of the text.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const candidates = c < 128 ? FUNCTIONS_BY_FIRST[c] : undefined;
      if (candidates) {
        for (const f of candidates) {
          if (text.startsWith(f, i) && !isWord(at(text, i + f.length)))
            return { index: i, length: f.length };
        }
      }
      if (c === 0x66 && foldlAt(text, i)) return { index: i, length: 6 };
    }
    // no `\b` inside the word
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

const boolean = words(["false", "true"]);

/** `[=!<>]=?|\+\+?|\|\||&&|\/\/|->?|[?@]`: the length at `s`, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const d = at(text, s + 1);
  switch (c) {
    case 0x3d: // =
    case 0x21: // !
    case 0x3c: // <
    case 0x3e: // >
      return d === 0x3d ? 2 : 1;
    case 0x2b: // +
      return d === 0x2b ? 2 : 1;
    case 0x7c: // |
      return d === 0x7c ? 2 : 0;
    case 0x26: // &
      return d === 0x26 ? 2 : 0;
    case SLASH:
      return d === SLASH ? 2 : 0;
    case 0x2d: // -
      return d === 0x3e ? 2 : 1;
    case 0x3f: // ?
    case 0x40: // @
      return 1;
    default:
      return 0;
  }
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const interpolationPattern: Pattern = { match: interpolation };

export const nix: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true, inside: { interpolation: interpolationPattern } },
  url: [{ match: schemeUrl }, { match: pathUrl }],
  antiquotation: { match: antiquotation, alias: "important" },
  number: { match: number },
  keyword: { match: keyword },
  function: { match: fn },
  boolean: { match: boolean },
  operator: { match: operator },
  punctuation: { match: oneOf("{}()[].,:;") },
};

interpolationPattern.inside = nix;

export const definition: LanguageDefinition = { prism: "nix", grammar: nix };
