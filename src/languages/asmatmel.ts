// Atmel AVR assembly as Obsidian has it: prism-asmatmel.js (no other component changes it, no
// hook). Token types in Obsidian's order. Only `comment` and `string` are greedy.
import { at, isDigit, isLineTerminator, isWord } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BACKSLASH = 0x5c;
const HASH = 0x23;

/** `;.*` (greedy): the next `;`, by lookup, to the end of its line. */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

const QUOTES = ['"', "'", "`"];

/**
 * The end of the string of quote `quote` whose body starts at `k`, or -1:
 * `(?:\\.|(?!\1)[^\\\r\n])*\1`. A backslash takes the next character unless it is a line
 * terminator (`.`), or the end; `\r` and `\n` end it (U+2028 and U+2029 don't). The loop's
 * alternatives are disjoint and nothing it took is a quote, so backtracking never closes it
 * elsewhere. Memoized per quote: the scan's end doesn't depend on where it started.
 */
function stringEnd(text: string, k: number, quote: number): number {
  const n = text.length;
  return memoized(memo(text, `asmatmel-string-${quote}`), k, (p) => {
    if (p >= n) return { done: -1 };
    const c = text.charCodeAt(p);
    if (c === BACKSLASH)
      return p + 1 < n && !isLineTerminator(text.charCodeAt(p + 1)) ? p + 2 : { done: -1 };
    if (c === quote) return { done: p + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    return p + 1;
  });
}

/** `(["'`])(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): the first quote, of any kind, that closes. */
const string: Matcher = (text, from) => {
  // the next occurrence of each quote, by lookup
  const next = QUOTES.map((q) => nextOccurrence(text, q, from));
  for (;;) {
    let best = -1;
    let which = -1;
    for (let i = 0; i < 3; i++) {
      const v = next[i]!;
      if (v >= 0 && (best < 0 || v < best)) {
        best = v;
        which = i;
      }
    }
    if (best < 0) return null;
    const end = stringEnd(text, best + 1, text.charCodeAt(best));
    if (end >= 0) return { index: best, length: end - best };
    next[which] = nextOccurrence(text, QUOTES[which]!, best + 1);
  }
};

/** `\w` by table, for ASCII (no other code unit is a word character). */
const WORD = new Uint8Array(128);
for (let c = 0; c < 128; c++) WORD[c] = isWord(c) ? 1 : 0;
const word = (c: number) => c < 128 && WORD[c] === 1;

/**
 * `\b(?:…)\b` where every alternative is word characters only: a match is a whole word (it
 * starts after a non-word character and ends before one), so it is the first word from `from`
 * on that `accepts` takes, whatever the alternatives' order. Only words starting with one of
 * `first` (all when undefined) are offered.
 */
function wholeWord(
  first: string | undefined,
  accepts: (text: string, s: number, e: number) => boolean,
): Matcher {
  const starts = new Uint8Array(128);
  for (let c = 0; c < 128; c++)
    starts[c] = first === undefined || first.includes(String.fromCharCode(c)) ? WORD[c]! : 0;
  return (text, from) => {
    const n = text.length;
    // a word that started before `from` has no `\b` at `from`
    let s = from;
    if (s > 0 && word(text.charCodeAt(s - 1))) while (s < n && word(text.charCodeAt(s))) s++;
    for (; s < n; s++) {
      const c = text.charCodeAt(s);
      if (c >= 128 || WORD[c] === 0) continue;
      let e = s + 1;
      while (e < n && word(text.charCodeAt(e))) e++;
      if (starts[c] === 1 && accepts(text, s, e)) return { index: s, length: e - s };
      s = e;
    }
    return null;
  };
}

/**
 * {@link wholeWord} for words that start with one of a few `letters`: jumps from one of them to
 * the next by lookup (the pattern runs again on what follows each match, and a letter that
 * doesn't occur would make every search scan to the end).
 */
function wholeWordAt(
  letters: string,
  accepts: (text: string, s: number, e: number) => boolean,
): Matcher {
  const list = [...letters];
  return (text, from) => {
    const n = text.length;
    const next = list.map((l) => nextOccurrence(text, l, from));
    for (;;) {
      let s = -1;
      let which = -1;
      for (let i = 0; i < next.length; i++) {
        const v = next[i]!;
        if (v >= 0 && (s < 0 || v < s)) {
          s = v;
          which = i;
        }
      }
      if (s < 0) return null;
      if (!word(at(text, s - 1))) {
        let e = s + 1;
        while (e < n && word(text.charCodeAt(e))) e++;
        if (accepts(text, s, e)) return { index: s, length: e - s };
      }
      next[which] = nextOccurrence(text, list[which]!, s + 1);
    }
  };
}

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;

/** Whether `text[s, e)` is `\d|[0-2]\d|3[01]`. */
function pinNumber(text: string, s: number, e: number): boolean {
  if (e - s === 1) return isDigit(text.charCodeAt(s));
  if (e - s !== 2) return false;
  const a = text.charCodeAt(s);
  const b = text.charCodeAt(s + 1);
  if (a >= 0x30 && a <= 0x32) return isDigit(b);
  return a === 0x33 && (b === 0x30 || b === 0x31);
}

/** `\b(?:PORT[A-Z]|DDR[A-Z]|(?:DD|P)[A-Z](?:\d|[0-2]\d|3[01]))\b` */
const constant = wholeWordAt("DP", (text, s, e) => {
  const length = e - s;
  if (length === 5 && text.startsWith("PORT", s) && isUpper(text.charCodeAt(s + 4))) return true;
  if (length === 4 && text.startsWith("DDR", s) && isUpper(text.charCodeAt(s + 3))) return true;
  if (text.startsWith("DD", s) && isUpper(at(text, s + 2)) && pinNumber(text, s + 3, e))
    return true;
  return text.charCodeAt(s) === 0x50 && isUpper(at(text, s + 1)) && pinNumber(text, s + 2, e);
});

/** `\.\w+(?= )`: a `.`, its whole word (giving word characters back never helps), a space. */
const directive: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf(".", from); q >= 0; q = text.indexOf(".", q + 1)) {
    let e = q + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (e > q + 1 && at(text, e) === 0x20) return { index: q, length: e - q };
  }
  return null;
};

/** `\br(?:\d|[12]\d|3[01])\b` */
const rRegister = wholeWordAt("r", (text, s, e) => {
  if (text.charCodeAt(s) !== 0x72) return false;
  if (e - s === 2) return isDigit(text.charCodeAt(s + 1));
  if (e - s !== 3) return false;
  const a = text.charCodeAt(s + 1);
  const b = text.charCodeAt(s + 2);
  if (a === 0x31 || a === 0x32) return isDigit(b);
  return a === 0x33 && (b === 0x30 || b === 0x31);
});

const OP_CODE_LIST = (
  "ADC ADD ADIW AND ANDI ASR BCLR BLD BRBC BRBS BRCC BRCS BREAK BREQ BRGE BRHC BRHS BRID BRIE " +
  "BRLO BRLT BRMI BRNE BRPL BRSH BRTC BRTS BRVC BRVS BSET BST CALL CBI CBR CLC CLH CLI CLN CLR " +
  "CLS CLT CLV CLZ COM CP CPC CPI CPSE DEC DES EICALL EIJMP ELPM EOR FMUL FMULS FMULSU ICALL " +
  "IJMP IN INC JMP LAC LAS LAT LD LPM LSL LSR MOV MOVW MUL MULS MULSU NEG NOP OR ORI OUT POP " +
  "PUSH RCALL RET RETI RJMP ROL ROR SBC SBCI SBI SBIC SBIS SBIW SBR SBRC SBRS SEC SEH SEI SEN " +
  "SER SES SET SEV SEZ SLEEP SPM ST SUB SUBI SWAP TST WDR XCH"
)
  .split(" ")
  .flatMap((w) => [w, w.toLowerCase()]);

// the op-codes by first character
const OP_CODES: Array<string[] | undefined> = [];
for (const w of OP_CODE_LIST) (OP_CODES[w.charCodeAt(0)] ??= []).push(w);

/**
 * `\b(?:ADC|…|xch)\b`: the listed mnemonics in upper or lower case, and three-character words
 * `LD[A-Za-z0-9]`, `ST[A-Z0-9]`, `ld[a-z0-9]`, `st[a-zA-Z0-9]`.
 */
const opCode = wholeWord(OP_CODE_LIST.map((w) => w[0]).join(""), (text, s, e) => {
  if (e - s === 3) {
    const a = text.charCodeAt(s);
    const b = text.charCodeAt(s + 1);
    const c = text.charCodeAt(s + 2);
    const digit = isDigit(c);
    if (a === 0x4c && b === 0x44 && (digit || isUpper(c) || isLower(c))) return true;
    if (a === 0x53 && b === 0x54 && (digit || isUpper(c))) return true;
    if (a === 0x6c && b === 0x64 && (digit || isLower(c))) return true;
    if (a === 0x73 && b === 0x74 && (digit || isUpper(c) || isLower(c))) return true;
  }
  const length = e - s;
  if (length > 6) return false;
  for (const w of OP_CODES[text.charCodeAt(s)]!) {
    if (w.length === length && text.startsWith(w, s)) return true;
  }
  return false;
});

const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/**
 * `#?<sigil><digits>\b` where `digits` are one or more word characters `isDigitOf` takes (at
 * least `min`, at most `max`): the run of them must be whole (a shorter one has a word character
 * after it) and end before a non-word character. Starts at the `#` before the sigil if there is
 * one at `from` or later.
 */
function sigilNumber(
  sigil: string,
  isDigitOf: (c: number) => boolean,
  min: number,
  max: number,
): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let q = text.indexOf(sigil, from); q >= 0; q = text.indexOf(sigil, q + 1)) {
      let e = q + 1;
      while (e < n && isDigitOf(text.charCodeAt(e))) e++;
      const count = e - q - 1;
      if (count < min || count > max || isWord(at(text, e))) continue;
      const s = q > from && text.charCodeAt(q - 1) === HASH ? q - 1 : q;
      return { index: s, length: e - s };
    }
    return null;
  };
}

/** `#?\$[\da-f]{2,4}\b` (i flag: ASCII letters only, no `u`) */
const hexNumber = sigilNumber("$", isHex, 2, 4);

/** `#?%[01]+\b` */
const binaryNumber = sigilNumber("%", (c) => c === 0x30 || c === 0x31, 1, Infinity);

/**
 * `#?\b\d+\b`: a word of digits only (giving digits back leaves a digit next: no `\b`), or one
 * right after a `#`, which the match then starts with.
 */
const decimalNumber: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!word(c)) continue;
    let e = s;
    while (e < n && isDigit(text.charCodeAt(e))) e++;
    if (e > s && !word(at(text, e)) && !word(at(text, s - 1))) {
      const start = s > from && text.charCodeAt(s - 1) === HASH ? s - 1 : s;
      return { index: start, length: e - start };
    }
    while (s + 1 < n && word(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\b[acznvshtixy]\b` (i flag): a one-letter word. */
const register = wholeWord("acznvshtixyACZNVSHTIXY", (text, s, e) => {
  if (e - s !== 1) return false;
  const c = text.charCodeAt(s) | 0x20;
  return c >= 0x61 && c <= 0x7a && "acznvshtixy".includes(String.fromCharCode(c));
});

/** `>>=?|<<=?|&[&=]?|\|[\|=]?|[-+*\/%^!=<>?]=?` */
// the characters an operator starts with: 1 for `[-+*\/%^!=?]` (`=` may follow), 2 for `<` and
// `>` (doubled, then `=`), 3 for `&` and `|` (doubled or `=`)
const OPERATOR = new Uint8Array(128);
for (const c of "-+*/%^!=?") OPERATOR[c.charCodeAt(0)] = 1;
for (const c of "<>") OPERATOR[c.charCodeAt(0)] = 2;
for (const c of "&|") OPERATOR[c.charCodeAt(0)] = 3;
const EQUALS = 0x3d;

const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    const kind = c < 128 ? OPERATOR[c] : 0;
    if (kind === 0) continue;
    const d = at(text, s + 1);
    if (kind === 2 && d === c) return { index: s, length: at(text, s + 2) === EQUALS ? 3 : 2 };
    if (kind === 3 && d === c) return { index: s, length: 2 };
    return { index: s, length: d === EQUALS ? 2 : 1 };
  }
  return null;
};

export const asmatmel: Grammar = {
  comment: { match: comment, greedy: true },
  string: { match: string, greedy: true },
  constant: { match: constant },
  directive: { match: directive, alias: "property" },
  "r-register": { match: rRegister, alias: "variable" },
  "op-code": { match: opCode, alias: "keyword" },
  "hex-number": { match: hexNumber, alias: "number" },
  "binary-number": { match: binaryNumber, alias: "number" },
  "decimal-number": { match: decimalNumber, alias: "number" },
  register: { match: register, alias: "variable" },
  operator: { match: operator },
  punctuation: { match: oneOf("(),:") },
};

export const definition: LanguageDefinition = { prism: "asmatmel", grammar: asmatmel };
