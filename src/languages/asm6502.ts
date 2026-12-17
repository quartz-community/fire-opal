// 6502 assembly as Obsidian has it: prism-asm6502.js (no other component changes it, no hook).
// Token types in Obsidian's order. No pattern is greedy, so there are no rematches: each pattern
// runs once over the fragments the earlier ones leave (lookaheads and `\b` stop at their edges).
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const SPACE = 0x20;
const HASH = 0x23;
const BACKSLASH = 0x5c;
const LF = 0x0a;
const CR = 0x0d;

/** `;.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  if (q < 0) return null;
  return { index: q, length: nextLineEnd(text, q + 1) - q };
};

/** The end of the `\w*` run from `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\.\w+(?= )`: a `.`, a word, then a plain space (U+0020 only). Giving word characters back
 * leaves a word character next, never a space, so only the whole word can match.
 */
const directive: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, ".", from); q >= 0; q = nextOccurrence(text, ".", q + 1)) {
    const e = wordEnd(text, q + 1);
    if (e > q + 1 && at(text, e) === SPACE) return { index: q, length: e - q };
  }
  return null;
};

const QUOTES = ['"', "'", "`"];
const MEMO_NAMES = ["asm6502-string-dq", "asm6502-string-sq", "asm6502-string-bt"];

/**
 * The end of the string of quote `kind` (0..2) whose body starts at `k`, or -1. The loop takes
 * `\\.` (a backslash and any character but a line terminator) or any character but the quote, a
 * backslash, `\r` and `\n` (U+2028 and U+2029 are body characters, but not after a backslash);
 * the two alternatives are disjoint, so the loop is deterministic. Giving iterations back never
 * helps: none starts with the quote. So the string closes on the first quote the loop meets, and
 * fails at `\r`, `\n`, a backslash before a line terminator or the end, or the end.
 *
 * Where a scan from a position ends doesn't depend on where it started, so it is memoized on the
 * text the fragment is part of (the pattern isn't greedy: every match leaves a new fragment), one
 * escape unit per step: an escaped quote's start begins right after a position on the path. An
 * end past the fragment is no match there (the fragment's end fails the loop).
 */
function stringEnd(text: string, k: number, kind: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const quote = QUOTES[kind].charCodeAt(0);
  const e = memoized(memo(root, MEMO_NAMES[kind]), k + offset, (p) => {
    if (p >= n) return { done: -1 };
    const c = root.charCodeAt(p);
    if (c === quote) return { done: p + 1 };
    if (c === BACKSLASH) {
      return p + 1 < n && !isLineTerminator(root.charCodeAt(p + 1)) ? p + 2 : { done: -1 };
    }
    return c === LF || c === CR ? { done: -1 } : p + 1;
  });
  return e >= 0 && e - offset <= text.length ? e - offset : -1;
}

/** `(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1`: the first quote (of any kind) that opens a string. */
const string: Matcher = (text, from) => {
  const next = [0, 0, 0];
  for (let kind = 0; kind < 3; kind++) next[kind] = nextOccurrence(text, QUOTES[kind], from);
  for (;;) {
    let kind = -1;
    for (let j = 0; j < 3; j++) if (next[j] >= 0 && (kind < 0 || next[j] < next[kind])) kind = j;
    if (kind < 0) return null;
    const q = next[kind];
    const end = stringEnd(text, q + 1, kind);
    if (end >= 0) return { index: q, length: end - q };
    next[kind] = nextOccurrence(text, QUOTES[kind], q + 1);
  }
};

// prettier-ignore
const OP_CODES = [
  "ADC", "AND", "ASL", "BCC", "BCS", "BEQ", "BIT", "BMI", "BNE", "BPL", "BRK", "BVC", "BVS",
  "CLC", "CLD", "CLI", "CLV", "CMP", "CPX", "CPY", "DEC", "DEX", "DEY", "EOR", "INC", "INX",
  "INY", "JMP", "JSR", "LDA", "LDX", "LDY", "LSR", "NOP", "ORA", "PHA", "PHP", "PLA", "PLP",
  "ROL", "ROR", "RTI", "RTS", "SBC", "SEC", "SED", "SEI", "STA", "STX", "STY", "TAX", "TAY",
  "TSX", "TXA", "TXS", "TYA",
];
const OP_CODE_WORDS = [...OP_CODES, ...OP_CODES.map((w) => w.toLowerCase())];

/** `[\da-f]` with `i` (no `u`: only ASCII folds to these). */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);
}

/** A match of `#?<sigil>…` whose part after the sigil at `q` ends at `e`: starts at a `#` before it. */
function withHash(text: string, from: number, q: number, e: number) {
  const s = q > from && text.charCodeAt(q - 1) === HASH ? q - 1 : q;
  return { index: s, length: e - s };
}

/**
 * `#?\$[\da-f]{1,4}\b` (`i`): up to four hex digits, then a non-word character. Giving a digit
 * back leaves a hex digit (a word character) next: no `\b`. A `#` start fails exactly when the
 * `$` after it does.
 */
const hexNumber: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "$", from); q >= 0; q = nextOccurrence(text, "$", q + 1)) {
    let e = q + 1;
    while (e < text.length && e < q + 5 && isHex(text.charCodeAt(e))) e++;
    if (e > q + 1 && !isWord(at(text, e))) return withHash(text, from, q, e);
  }
  return null;
};

/** `#?%[01]+\b`: the whole run of binary digits, then a non-word character. */
const binaryNumber: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "%", from); q >= 0; q = nextOccurrence(text, "%", q + 1)) {
    let e = q + 1;
    while (e < text.length && (text.charCodeAt(e) === 0x30 || text.charCodeAt(e) === 0x31)) e++;
    if (e > q + 1 && !isWord(at(text, e))) return withHash(text, from, q, e);
  }
  return null;
};

/**
 * `#?\b\d+\b`: a word made of digits only (giving digits back leaves a digit next). The `#` is
 * taken when it is right before the word; without it, `\b` at a `#` fails (`#` isn't a digit).
 */
const decimalNumber: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      let d = s;
      while (d < e && isDigit(text.charCodeAt(d))) d++;
      if (d === e) return withHash(text, from, s, e);
    }
    s = e - 1;
  }
  return null;
};

/** `\b[xya]\b` (`i`): a one-letter word x, y or a in either case. */
const register: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (e === s + 1 && !isWord(at(text, s - 1))) {
      const l = c | 0x20;
      if (l === 0x78 || l === 0x79 || l === 0x61) return { index: s, length: 1 };
    }
    s = e - 1;
  }
  return null;
};

export const asm6502: Grammar = {
  comment: { match: comment },
  directive: { match: directive, alias: "property" },
  string: { match: string },
  "op-code": { match: words(OP_CODE_WORDS), alias: "keyword" },
  "hex-number": { match: hexNumber, alias: "number" },
  "binary-number": { match: binaryNumber, alias: "number" },
  "decimal-number": { match: decimalNumber, alias: "number" },
  register: { match: register, alias: "variable" },
  punctuation: { match: oneOf("(),:") },
};

export const definition: LanguageDefinition = { prism: "asm6502", grammar: asm6502 };
