// ARM assembly (armasm) as Obsidian has it: prism-armasm.js. Token types in Obsidian's order.
import { at, isBoundary, isDigit, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[ \t]` */
const isBlank = (c: number) => c === 0x20 || c === 0x09;
/** `[0-9a-f]` (i flag, without `u`: ASCII folding only) */
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of the run of characters `ok` accepts that starts at `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/**
 * The first position at or after `from` where `needle` occurs and `matches(position)` holds, or
 * -1. Whether a start matches doesn't depend on `from` (no lookbehind), so a greedy pattern
 * searched again and again (rematches) skips the starts that fail by a memo, named `name`.
 */
function firstMatching(
  text: string,
  from: number,
  needle: string,
  name: string,
  matches: (q: number) => boolean,
): number {
  const first = nextOccurrence(text, needle, from);
  if (first < 0) return -1;
  return memoized(memo(text, name), first, (q) => {
    if (matches(q)) return { done: q };
    const next = nextOccurrence(text, needle, q + 1);
    return next < 0 ? { done: -1 } : next;
  });
}

/** `;.*` (greedy) */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * `"(?:[^"\r\n]|"")*"` at the quote `i`: the end, or -1. The loop takes doubled quotes; without a
 * closing quote before the line break (or the end), the regex gives the last doubled quote back
 * and closes on its first half (`"a""b` is `"a"`).
 */
function stringEnd(text: string, i: number): number {
  // Where the scan from a position ends doesn't depend on where the string started: long scans
  // are remembered (from the 65th step on): a closing quote's end, or, without one, the last
  // doubled quote found (stored as -(position + 2); one before the position it is read at isn't
  // on that reader's way, and it keeps its own).
  const handle = memo(text, "armasm-string-end");
  let m: Map<number, number> | undefined;
  let path: number[] | undefined;
  let k = i + 1;
  let steps = 0;
  let close = -1;
  let lastDoubled = -1;
  for (;;) {
    if (++steps > 64) {
      if (steps === 65) m = handle();
      if (m) {
        const v = m.get(k);
        if (v !== undefined) {
          if (v >= 0) close = v;
          else if (-v - 2 >= k) lastDoubled = -v - 2;
          break;
        }
        (path ??= []).push(k);
      }
    }
    if (k >= text.length) break;
    const c = text.charCodeAt(k);
    if (c === 0x22) {
      if (at(text, k + 1) === 0x22) {
        lastDoubled = k;
        k += 2;
      } else {
        close = k + 1;
        break;
      }
    } else if (c === 0x0a || c === 0x0d) break;
    else k++;
  }
  if (m && path) {
    const v = close >= 0 ? close : -(lastDoubled + 2);
    for (const p of path) m.set(p, v);
  }
  return close >= 0 ? close : lastDoubled >= 0 ? lastDoubled + 1 : -1;
}

/** `"(?:[^"\r\n]|"")*"` (greedy) */
const string: Matcher = (text, from) => {
  const q = firstMatching(text, from, '"', "armasm-string", (s) => stringEnd(text, s) >= 0);
  return q < 0 ? null : { index: q, length: stringEnd(text, q) - q };
};

/**
 * Inside a string: `((?:^|[^$])(?:\${2})*)\$\w+` (lookbehind). A run of `$` of odd length after
 * a character other than `$` (or at the start), then a word: the token is the run's last `$` and
 * the word. A run of even length has no token.
 */
const stringVariable: Matcher = (text, from) => {
  for (let r = text.indexOf("$", from); r >= 0; r = text.indexOf("$", r + 1)) {
    if (r > 0 && text.charCodeAt(r - 1) === 0x24) continue;
    const e = runEnd(text, r, (c) => c === 0x24);
    // the lookbehind starts at the character before the run (or at `^`): at `from` or later
    const startOk = r === 0 ? from === 0 : r - 1 >= from;
    if (startOk && (e - r) % 2 === 1 && isWord(at(text, e)))
      return { index: e - 1, length: runEnd(text, e, isWord) - e + 1 };
    r = e - 1;
  }
  return null;
};

/** `'(?:[^'\r\n]{0,4}|'')'` at the quote `i`: the end, or -1 (`''` never gets to the second branch). */
function charEnd(text: string, i: number): number {
  let k = i + 1;
  while (k < text.length && k < i + 5) {
    const c = text.charCodeAt(k);
    if (c === 0x27 || c === 0x0a || c === 0x0d) break;
    k++;
  }
  return at(text, k) === 0x27 ? k + 1 : -1;
}

/** `'(?:[^'\r\n]{0,4}|'')'` (greedy) */
const char: Matcher = (text, from) => {
  const q = firstMatching(text, from, "'", "armasm-char", (s) => charEnd(text, s) >= 0);
  return q < 0 ? null : { index: q, length: charEnd(text, q) - q };
};

const isSymbolPart = (c: number) => isWord(c) || c === 0x40;

/** `\|[\w@]+\|` at the bar `i`: the end, or -1. */
function versionSymbolEnd(text: string, i: number): number {
  const e = runEnd(text, i + 1, isSymbolPart);
  return e > i + 1 && at(text, e) === 0x7c ? e + 1 : -1;
}

/** `\|[\w@]+\|` (greedy) */
const versionSymbol: Matcher = (text, from) => {
  const q = firstMatching(
    text,
    from,
    "|",
    "armasm-version-symbol",
    (s) => versionSymbolEnd(text, s) >= 0,
  );
  return q < 0 ? null : { index: q, length: versionSymbolEnd(text, q) - q };
};

const DIRECTIVES = [
  "ALIAS",
  "ALIGN",
  "AREA",
  "ARM",
  "ASSERT",
  "ATTR",
  "CN",
  "CODE",
  "CODE16",
  "CODE32",
  "COMMON",
  "CP",
  "DATA",
  "DCB",
  "DCD",
  "DCDO",
  "DCDU",
  "DCFD",
  "DCFDU",
  "DCI",
  "DCQ",
  "DCQU",
  "DCW",
  "DCWU",
  "DN",
  "ELIF",
  "ELSE",
  "END",
  "ENDFUNC",
  "ENDIF",
  "ENDP",
  "ENTRY",
  "EQU",
  "EXPORT",
  "EXPORTAS",
  "EXTERN",
  "FIELD",
  "FILL",
  "FN",
  "FUNCTION",
  "GBLA",
  "GBLL",
  "GBLS",
  "GET",
  "GLOBAL",
  "IF",
  "IMPORT",
  "INCBIN",
  "INCLUDE",
  "INFO",
  "KEEP",
  "LCLA",
  "LCLL",
  "LCLS",
  "LTORG",
  "MACRO",
  "MAP",
  "MEND",
  "MEXIT",
  "NOFP",
  "OPT",
  "PRESERVE8",
  "PROC",
  "QN",
  "READONLY",
  "RELOC",
  "REQUIRE",
  "REQUIRE8",
  "RLIST",
  "ROUT",
  "SETA",
  "SETL",
  "SETS",
  "SN",
  "SPACE",
  "SUBT",
  "THUMB",
  "THUMBX",
  "TTL",
  "WEND",
  "WHILE",
];

/**
 * `\b[A-Z.]+\b` at `p`, where the character before `p` is no word character: the end, or -1.
 * The run of `[A-Z.]` gives back characters until a `\b` follows (`A.b` is `A`).
 */
function upperWordEnd(text: string, p: number): number {
  if (!isUpper(at(text, p))) return -1; // `\b` before a `.` needs a word character before it
  const q = runEnd(text, p, (c) => isUpper(c) || c === 0x2e);
  for (let r = q; r > p; r--) if (isBoundary(text, r)) return r;
  return -1;
}

/**
 * The instruction after the lookbehind's line break, at `l`:
 * `[ \t]*(?:(?:[A-Z][A-Z0-9_]*[a-z]\w*|[a-z]\w*|\d+)[ \t]+)?\b[A-Z.]+\b`: its start and end, or
 * null. Spaces given back never help (a label or instruction can't start with one).
 */
function instructionAt(text: string, l: number): [number, number] | null {
  const p = runEnd(text, l, isBlank);
  const c = at(text, p);
  // a label, then spaces: a word with a lower-case letter (after its first character, if that is
  // upper case), or digits
  let labelEnd = -1;
  if (isUpper(c)) {
    const w = runEnd(text, p + 1, isWord);
    let lower = false;
    for (let k = p + 1; k < w; k++) if (isLower(text.charCodeAt(k))) lower = true;
    if (lower) labelEnd = w;
  } else if (isLower(c)) labelEnd = runEnd(text, p + 1, isWord);
  else if (isDigit(c)) labelEnd = runEnd(text, p + 1, isDigit);
  if (labelEnd >= 0 && isBlank(at(text, labelEnd))) {
    const s = runEnd(text, labelEnd, isBlank);
    const e = upperWordEnd(text, s);
    if (e >= 0) return [s, e];
  }
  // without a label
  const e = upperWordEnd(text, p);
  return e >= 0 ? [p, e] : null;
}

/**
 * `((?:^|(?:^|[^\\])(?:\r\n?|\n))[ \t]*(?:LABEL[ \t]+)?)\b[A-Z.]+\b` (lookbehind, no `m`): at the
 * start of the text, or after a line break that isn't escaped. The lookbehind starts at `^` or
 * at the character before the break (a `\r` before `\n` counts: `\\\r\n` has a start at the `\r`).
 */
const instruction: Matcher = (text, from) => {
  const found = (r: [number, number] | null) => (r ? { index: r[0], length: r[1] - r[0] } : null);
  if (from === 0) {
    const r = instructionAt(text, 0);
    if (r) return found(r);
  }
  for (let b = from === 0 ? 0 : from + 1; b < text.length; b++) {
    const c = text.charCodeAt(b);
    if (c !== 0x0a && c !== 0x0d) continue;
    if (b > 0 && text.charCodeAt(b - 1) === 0x5c) continue;
    // `\r\n?` takes the `\n` (without it, nothing follows that could match)
    const l = c === 0x0d && at(text, b + 1) === 0x0a ? b + 2 : b + 1;
    const r = instructionAt(text, l);
    if (r) return found(r);
  }
  return null;
};

/** `\$\w+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    const e = runEnd(text, s + 1, isWord);
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/** `e-?\d+` (i flag) at `p`: the end, or -1. */
function exponentEnd(text: string, p: number): number {
  const c = at(text, p);
  if (c !== 0x65 && c !== 0x45) return -1;
  let q = p + 1;
  if (at(text, q) === 0x2d && isDigit(at(text, q + 1))) q++;
  if (!isDigit(at(text, q))) return -1;
  return runEnd(text, q, isDigit);
}

/** `(?:e-?\d+)?\b` after `p`: the end, or -1 (the exponent first, then without it). */
function exponentThenBoundary(text: string, p: number): number {
  const e = exponentEnd(text, p);
  if (e >= 0 && isBoundary(text, e)) return e;
  return isBoundary(text, p) ? p : -1;
}

/**
 * `(?:\b[2-9]_\d+|(?:\b\d+(?:\.\d+)?|\B\.\d+)(?:e-?\d+)?|\b0(?:[fd]_|x)[0-9a-f]+|&[0-9a-f]+)\b`
 * (i flag) at `s`: the end, or -1. Digits given back never help (`\b` between two digits fails).
 */
function numberEnd(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x26) {
    const h = runEnd(text, s + 1, isHex);
    return h > s + 1 && !isWord(at(text, h)) ? h : -1;
  }
  if (c === 0x2e) {
    // \B before a `.`: no word character before it
    if (isWord(at(text, s - 1)) || !isDigit(at(text, s + 1))) return -1;
    return exponentThenBoundary(text, runEnd(text, s + 1, isDigit));
  }
  if (!isDigit(c) || isWord(at(text, s - 1))) return -1;
  // \b[2-9]_\d+\b
  if (c >= 0x32 && at(text, s + 1) === 0x5f && isDigit(at(text, s + 2))) {
    const d = runEnd(text, s + 2, isDigit);
    if (!isWord(at(text, d))) return d;
  }
  // \b\d+(?:\.\d+)?(?:e-?\d+)?\b: with the fraction, then without
  const d = runEnd(text, s, isDigit);
  if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
    const e = exponentThenBoundary(text, runEnd(text, d + 1, isDigit));
    if (e >= 0) return e;
  }
  const e = exponentThenBoundary(text, d);
  if (e >= 0) return e;
  // \b0(?:[fd]_|x)[0-9a-f]+\b
  if (c === 0x30) {
    const n = at(text, s + 1) | 0x20;
    const h =
      n === 0x78 ? s + 2 : (n === 0x66 || n === 0x64) && at(text, s + 2) === 0x5f ? s + 3 : -1;
    if (h >= 0) {
      const end = runEnd(text, h, isHex);
      if (end > h && !isWord(at(text, end))) return end;
    }
  }
  return -1;
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x26 && c !== 0x2e && !isDigit(c)) continue;
    const e = numberEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `\b(?:r\d|lr)\b` */
const register: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c !== 0x72 && c !== 0x6c) continue;
    if (isWord(at(text, s - 1)) || isWord(at(text, s + 2))) continue;
    const n = at(text, s + 1);
    if (c === 0x72 ? isDigit(n) : n === 0x72) return { index: s, length: 2 };
  }
  return null;
};

/** `<>|<<|>>|&&|\|\||[=!<>/]=?|[+\-*%#?&|^]|:[A-Z]+:` at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x3c: // <
      return n === 0x3e || n === 0x3c || n === 0x3d ? 2 : 1;
    case 0x3e: // >
      return n === 0x3e || n === 0x3d ? 2 : 1;
    case 0x26: // &
      return n === 0x26 ? 2 : 1;
    case 0x7c: // |
      return n === 0x7c ? 2 : 1;
    case 0x3d: // =
    case 0x21: // !
    case 0x2f: // /
      return n === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x2d: // -
    case 0x2a: // *
    case 0x25: // %
    case 0x23: // #
    case 0x3f: // ?
    case 0x5e: // ^
      return 1;
    case 0x3a: {
      // :
      const e = runEnd(text, s + 1, isUpper);
      return e > s + 1 && at(text, e) === 0x3a ? e + 1 - s : 0;
    }
  }
  return 0;
}

const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

export const armasm: Grammar = {
  comment: { match: comment, greedy: true },
  string: {
    match: string,
    greedy: true,
    inside: { variable: { match: stringVariable } },
  },
  char: { match: char, greedy: true },
  "version-symbol": { match: versionSymbol, greedy: true, alias: "property" },
  boolean: { match: words(["FALSE", "TRUE"]) },
  directive: { match: words(DIRECTIVES), alias: "property" },
  instruction: { match: instruction, alias: "keyword" },
  variable: { match: variable },
  number: { match: number },
  register: { match: register, alias: "symbol" },
  operator: { match: operator },
  punctuation: { match: oneOf("()[],") },
};

export const definition: LanguageDefinition = { prism: "armasm", grammar: armasm };
