// BQN as Obsidian has it: prism-bqn.js (no other component changes it, no hook, nothing inside).
// Token types in Obsidian's order. BQN's special names (`𝕨`, `𝔽`, …) are astral characters:
// without the `u` flag Prism's regexes see their two UTF-16 halves, and so do these matchers.
import { at, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const HIGH_MINUS = 0xaf; // ¯
const INFINITY = 0x221e; // ∞
const PI = 0x3c0; // π
const QUOTE = 0x22; // "

/** `[A-Za-z_]` */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/** `[\w¯∞π]` */
const isNamePart = (c: number) => isWord(c) || c === HIGH_MINUS || c === INFINITY || c === PI;

/** `\d+` from `i`: the end (`i` when there is no digit). */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `[\w¯∞π]*` from `i`: the end. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNamePart(text.charCodeAt(i))) i++;
  return i;
}

// ------------------------------------------------------------------------- shebang and comment

/**
 * `^#![ \t]*\/.*` (greedy, no `m` flag): only at the start of the text. `[ \t]*` can't give back
 * a `/`, so the spaces and tabs are followed by the slash or nothing matches.
 */
const shebang: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("#!")) return null;
  let k = 2;
  while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
  if (at(text, k) !== 0x2f) return null;
  return { index: 0, length: nextLineEnd(text, k + 1) };
};

/** `#.*` (greedy) */
const comment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "#", from);
  return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
};

// ---------------------------------------------------------------------------------- literals

/**
 * `"(?:[^"]|"")*"` at the quote `s`: the end, or -1. `[^"]` takes every other character (line
 * breaks too); the loop takes `""` pairs and stops at a lone quote, which closes. At the end of
 * the text without one, the regex gives the last pair back and closes on its first quote (with
 * no pair: no match). Where the scan from a position ends doesn't depend on where the string
 * started, so long scans are remembered: a close's end, or, without one, the last pair found
 * (stored as -(position + 2); a pair before the position it is read at isn't on that reader's
 * way, and it keeps its own).
 */
function stringEnd(text: string, s: number): number {
  const handle = memo(text, "bqn-string");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = s + 1;
  let steps = 0;
  let close = -1;
  let lastPair = -1;
  for (;;) {
    if (++steps > 16) {
      if (steps === 17) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastPair = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    const q = nextOccurrence(text, '"', k);
    if (q < 0) break;
    if (at(text, q + 1) === QUOTE) {
      lastPair = q;
      k = q + 2;
    } else {
      close = q + 1;
      break;
    }
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastPair + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastPair >= 0 ? lastPair + 1 : -1;
}

/**
 * The string pattern (greedy). A quote that finds no close has only pairs after it (or no quote
 * at all), and so has every later quote: the search ends there.
 */
const string: Matcher = (text, from) => {
  const s = nextOccurrence(text, '"', from);
  if (s < 0) return null;
  const end = stringEnd(text, s);
  return end < 0 ? null : { index: s, length: end - s };
};

/**
 * `'(?:[\s\S]|[\uD800-\uDBFF][\uDC00-\uDFFF])'` (greedy): any one code unit between quotes, or
 * else a surrogate pair (the first alternative takes the high half and then needs the quote).
 */
const character: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "'", from); s >= 0; s = nextOccurrence(text, "'", s + 1)) {
    if (s + 2 >= text.length) return null;
    if (text.charCodeAt(s + 2) === 0x27) return { index: s, length: 3 };
    const h = text.charCodeAt(s + 1);
    const l = text.charCodeAt(s + 2);
    if (h >= 0xd800 && h <= 0xdbff && l >= 0xdc00 && l <= 0xdfff && at(text, s + 3) === 0x27)
      return { index: s, length: 4 };
  }
  return null;
};

// -------------------------------------------------------------------------------- names, dots

/** `•[\w¯.∞π]+[\w¯.∞π]*`: the run after the bullet, at least one character of it. */
const systemFunction: Matcher = (text, from) => {
  for (let s = text.indexOf("•", from); s >= 0; s = text.indexOf("•", s + 1)) {
    let e = s + 1;
    for (; e < text.length; e++) {
      const c = text.charCodeAt(e);
      if (!isNamePart(c) && c !== 0x2e) break;
    }
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `\{(?=.*\}\.)|\}\.`: a `{` with a `}.` later on its line (`.*` stops at every line
 * terminator), or a `}.`.
 */
const bracketNamespace: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x7b) {
      const q = nextOccurrence(text, "}.", s + 1);
      if (q >= 0 && q < nextLineEnd(text, s + 1)) return { index: s, length: 1 };
    } else if (c === 0x7d && at(text, s + 1) === 0x2e) return { index: s, length: 2 };
  }
  return null;
};

/** The low halves of `𝕨 𝕩 𝕗 𝕘 𝕤 𝕣 𝕎 𝕏 𝔽 𝔾 𝕊` (all `\uD835` + one of these). */
const SPECIAL_LOW = new Set(
  Array.from("𝕨𝕩𝕗𝕘𝕤𝕣𝕎𝕏𝔽𝔾𝕊", (ch) => {
    if (ch.charCodeAt(0) !== 0xd835) throw new Error("bqn: special name outside U+1D400");
    return ch.charCodeAt(1);
  }),
);
const R_LOW = "𝕣".charCodeAt(1);

/** `(?:𝕨|𝕩|𝕗|𝕘|𝕤|𝕣|𝕎|𝕏|𝔽|𝔾|𝕊|_𝕣_|_𝕣)`, by code unit. */
const specialName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0xd835) {
      if (SPECIAL_LOW.has(at(text, s + 1))) return { index: s, length: 2 };
    } else if (c === 0x5f && at(text, s + 1) === 0xd835 && at(text, s + 2) === R_LOW) {
      return { index: s, length: at(text, s + 3) === 0x5f ? 4 : 3 };
    }
  }
  return null;
};

/**
 * `[A-Za-z_][\w¯∞π]*\.`: the class has no dot, so the run is followed by the dot or nothing
 * matches; every later start in the run ends at the same place, so a failed run is skipped.
 */
const nameNamespace: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isNameStart(text.charCodeAt(s))) continue;
    const e = nameEnd(text, s + 1);
    if (at(text, e) === 0x2e) return { index: s, length: e + 1 - s };
    s = e;
  }
  return null;
};

/** `[A-Za-z_][\w¯∞π]*` */
const name: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isNameStart(text.charCodeAt(s))) return { index: s, length: nameEnd(text, s + 1) - s };
  }
  return null;
};

// ------------------------------------------------------------------------------------ numbers

/**
 * `\d+(?:\.\d+)?[eE]¯?\d+`: the digits can't give back usefully (a dot or an `e` follows them),
 * the fraction is given back when no `e` follows it, and `¯?` when no digit follows it. Later
 * starts in a run of digits end alike, so a failed run is skipped.
 */
const scientific: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    const r = digitsEnd(text, s + 1);
    const tryE = (x: number): number => {
      const c = at(text, x);
      if (c !== 0x65 && c !== 0x45) return -1;
      if (at(text, x + 1) === HIGH_MINUS && isDigit(at(text, x + 2))) return digitsEnd(text, x + 2);
      return isDigit(at(text, x + 1)) ? digitsEnd(text, x + 1) : -1;
    };
    let end = -1;
    if (at(text, r) === 0x2e && isDigit(at(text, r + 1))) end = tryE(digitsEnd(text, r + 1));
    if (end < 0) end = tryE(r);
    if (end >= 0) return { index: s, length: end - s };
    s = r - 1;
  }
  return null;
};

/** `(?:e[+¯]?\d+|E[+¯]?\d+)?` from `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === HIGH_MINUS) k++;
  const e = digitsEnd(text, k);
  return e > k ? e : i;
}

/**
 * `\d*\.?\b\d+(?:exponent)?` at `p`: the end, or -1. `\d*` gives back digit by digit; the `\b`
 * before `\d+` holds after a dot, or at `p` itself after a non-word character, never inside the
 * run. So: the run, a dot and digits; or else the run alone, at a boundary.
 */
function decimalEnd(text: string, p: number): number {
  const run = digitsEnd(text, p);
  if (at(text, run) === 0x2e && isDigit(at(text, run + 1)))
    return exponentEnd(text, digitsEnd(text, run + 1));
  if (run > p && !isWord(at(text, p - 1))) return exponentEnd(text, run);
  return -1;
}

const isSpecialNumber = (c: number) => c === HIGH_MINUS || c === INFINITY || c === PI;

/** `(?:\d*\.?\b\d+(?:exponent)?|¯|∞|π)` at `p`: the end, or -1. */
function realEnd(text: string, p: number): number {
  const d = decimalEnd(text, p);
  if (d >= 0) return d;
  return isSpecialNumber(at(text, p)) ? p + 1 : -1;
}

/** `(?:(?:\d+(?:\.\d+)?|\.\d+)(?:exponent)?|¯|∞|π)` at `p` (the imaginary part): the end, or -1. */
function imaginaryEnd(text: string, p: number): number {
  const run = digitsEnd(text, p);
  if (run > p) {
    const end =
      at(text, run) === 0x2e && isDigit(at(text, run + 1)) ? digitsEnd(text, run + 1) : run;
    return exponentEnd(text, end);
  }
  if (at(text, p) === 0x2e && isDigit(at(text, p + 1)))
    return exponentEnd(text, digitsEnd(text, p + 1));
  return isSpecialNumber(at(text, p)) ? p + 1 : -1;
}

/** `(?:j¯?(?:…))?` at `i` (lower-case `j` only): the end. */
function complexEnd(text: string, i: number): number {
  if (at(text, i) !== 0x6a) return i;
  if (at(text, i + 1) === HIGH_MINUS) {
    const e = imaginaryEnd(text, i + 2);
    // without the sign, `¯` itself is the part
    return e >= 0 ? e : i + 2;
  }
  const e = imaginaryEnd(text, i + 1);
  return e >= 0 ? e : i;
}

/** `[¯∞π]?(?:…)(?:j…)?` at `s`: the end, or -1. */
function numberAt(text: string, s: number): number {
  let end = -1;
  if (isSpecialNumber(text.charCodeAt(s))) end = realEnd(text, s + 1);
  if (end < 0) end = realEnd(text, s);
  return end < 0 ? -1 : complexEnd(text, end);
}

/** The word-number pattern: a match can start only at `¯`, `∞`, `π`, a digit or a dot. */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isSpecialNumber(c) || c === 0x2e) {
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
    } else if (isDigit(c)) {
      const end = numberAt(text, s);
      if (end >= 0) return { index: s, length: end - s };
      // every later digit of the run has a digit before it: no boundary, and the same dot
      s = digitsEnd(text, s) - 1;
    }
  }
  return null;
};

export const bqn: Grammar = {
  shebang: { match: shebang, alias: "important", greedy: true },
  comment: { match: comment, greedy: true },
  "string-literal": { match: string, greedy: true, alias: "string" },
  "character-literal": { match: character, greedy: true, alias: "char" },
  function: { match: systemFunction },
  "dot-notation-on-brackets": { match: bracketNamespace, alias: "namespace" },
  "special-name": { match: specialName, alias: "keyword" },
  "dot-notation-on-name": { match: nameNamespace, alias: "namespace" },
  "word-number-scientific": { match: scientific, alias: "number" },
  "word-name": { match: name, alias: "symbol" },
  "word-number": { match: number, alias: "number" },
  "null-literal": { match: oneOf("@"), alias: "char" },
  "primitive-functions": {
    match: oneOf("-+×÷⋆√⌊⌈|¬∧∨<>≠=≤≥≡≢⊣⊢⥊∾≍⋈↑↓↕«»⌽⍉/⍋⍒⊏⊑⊐⊒∊⍷⊔!"),
    alias: "operator",
  },
  "primitive-1-operators": { match: oneOf("`˜˘¨⁼⌜´˝˙"), alias: "operator" },
  "primitive-2-operators": { match: oneOf("∘⊸⟜○⌾⎉⚇⍟⊘◶⎊"), alias: "operator" },
  punctuation: { match: oneOf("←⇐↩(){}⟨⟩[]‿·⋄,.;:?") },
};

export const definition: LanguageDefinition = { prism: "bqn", grammar: bqn };
