// C++ as Obsidian has it: prism-cpp.js (`Prism.languages.extend('c', …)`: `class-name`, `keyword`,
// `number`, `operator` and `boolean` replaced; `module` and `raw-string` inserted before `string`,
// `generic-function` before `keyword`, `double-colon` before `operator`, `base-clause` before
// `class-name`), with what later components insert into it: prism-cilkcpp.js's
// `parallel-keyword` (before `function`) and prism-opencl.js's host API with `type-opencl-host-cpp`
// (before `keyword`). The effective grammar is `scripts/dump-grammar.ts cpp 3`. Token types in
// Obsidian's order.
//
// Three grammars, as in Prism: C++ itself (`cpp`, inside its macros' expressions and generic
// functions' arguments); `base-clause`'s inside, a copy of C++ made before the other components
// inserted their types, with a `class-name` of its own; and that copy's own copy of C++
// (`cppCopy`: inside the macros and generic functions of a base clause), without `base-clause`,
// cilk and opencl. C's matchers are reused (`cMatchers`).
import { at, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { literal, words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { cMatchers as c } from "./c";
import { clikeMatchers, quotedEnd } from "./clike";
import type { LanguageDefinition } from "./definition";

const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const DQUOTE = 0x22;
const SQUOTE = 0x27;
const LPAREN = 0x28;
const RPAREN = 0x29;
const DOT = 0x2e;
const COLON = 0x3a;
const SEMI = 0x3b;
const LT = 0x3c;
const GT = 0x3e;
const BACKSLASH = 0x5c;
const UNDERSCORE = 0x5f;
const LBRACE = 0x7b;
const RBRACE = 0x7d;
const TILDE = 0x7e;

/** `keyword` (prism-cpp.js): `\b(?:…)\b`, every alternative a whole word. */
const CPP_KEYWORDS = [
  "alignas",
  "alignof",
  "asm",
  "auto",
  "bool",
  "break",
  "case",
  "catch",
  "char",
  "char16_t",
  "char32_t",
  "char8_t",
  "class",
  "co_await",
  "co_return",
  "co_yield",
  "compl",
  "concept",
  "const",
  "const_cast",
  "consteval",
  "constexpr",
  "constinit",
  "continue",
  "decltype",
  "default",
  "delete",
  "do",
  "double",
  "dynamic_cast",
  "else",
  "enum",
  "explicit",
  "export",
  "extern",
  "final",
  "float",
  "for",
  "friend",
  "goto",
  "if",
  "import",
  "inline",
  "int",
  "int16_t",
  "int32_t",
  "int64_t",
  "int8_t",
  "long",
  "module",
  "mutable",
  "namespace",
  "new",
  "noexcept",
  "nullptr",
  "operator",
  "override",
  "private",
  "protected",
  "public",
  "register",
  "reinterpret_cast",
  "requires",
  "return",
  "short",
  "signed",
  "sizeof",
  "static",
  "static_assert",
  "static_cast",
  "struct",
  "switch",
  "template",
  "this",
  "thread_local",
  "throw",
  "try",
  "typedef",
  "typeid",
  "typename",
  "uint16_t",
  "uint32_t",
  "uint64_t",
  "uint8_t",
  "union",
  "unsigned",
  "using",
  "virtual",
  "void",
  "volatile",
  "wchar_t",
  "while",
];
const KEYWORD_SET = new Set(CPP_KEYWORDS);

/** `type-opencl-host-cpp` (prism-opencl.js, the classes of cl2.h). */
const OPENCL_HOST_CPP_TYPES = [
  "Buffer",
  "BufferGL",
  "BufferRenderGL",
  "CommandQueue",
  "Context",
  "Device",
  "DeviceCommandQueue",
  "EnqueueArgs",
  "Event",
  "Image",
  "Image1D",
  "Image1DArray",
  "Image1DBuffer",
  "Image2D",
  "Image2DArray",
  "Image2DGL",
  "Image3D",
  "Image3DGL",
  "ImageFormat",
  "ImageGL",
  "Kernel",
  "KernelFunctor",
  "LocalSpaceArg",
  "Memory",
  "NDRange",
  "Pipe",
  "Platform",
  "Program",
  "SVMAllocator",
  "SVMTraitAtomic",
  "SVMTraitCoarse",
  "SVMTraitFine",
  "SVMTraitReadOnly",
  "SVMTraitReadWrite",
  "SVMTraitWriteOnly",
  "Sampler",
  "UserEvent",
];

/** The alternative operators (`\b(?:and|…)\b` in `operator`). */
const OPERATOR_WORDS = new Set([
  "and",
  "and_eq",
  "bitand",
  "bitor",
  "not",
  "not_eq",
  "or",
  "or_eq",
  "xor",
  "xor_eq",
]);

/** `[a-z]` with the `i` flag (ASCII only without `u`). */
function isLetter(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
}

/** `[a-z_]` with the `i` flag. */
function isNameStart(c: number): boolean {
  return isLetter(c) || c === UNDERSCORE;
}

/** The end of the run of word characters that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `i` is a word's start: `\b` before a word character. */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

/**
 * The next occurrence of either of two words at `from` or later (by lookup in a long text).
 */
function nextOfTwo(text: string, a: string, b: string, from: number): number {
  const i = nextOccurrence(text, a, from);
  const j = nextOccurrence(text, b, from);
  return i < 0 ? j : j < 0 ? i : Math.min(i, j);
}

// --------------------------------------------------------------------------------------- module

/**
 * `<mod-name>`: `\b(?!\b<keyword>\b)\w+(?:\s*\.\s*\w+)*\b` at `q`, where the character before is
 * no word character (so `\b` needs one at `q`): the end, or -1. The first word mustn't be a
 * keyword (the lookahead's `\b` after it makes that the whole word). Each `\w+` takes a whole
 * word (giving back leaves neither `\b` nor a `.`), and nothing after the loop can fail it.
 */
function modNameEnd(text: string, q: number): number {
  if (!isWord(at(text, q))) return -1;
  let e = wordEnd(text, q + 1);
  if (KEYWORD_SET.has(text.slice(q, e))) return -1;
  for (;;) {
    const d = skipSpace(text, e);
    if (at(text, d) !== DOT) return e;
    const w = skipSpace(text, d + 1);
    if (!isWord(at(text, w))) return e;
    e = wordEnd(text, w + 1);
  }
}

/**
 * What follows `import`/`module` and spaces at `q`: `"…"` (a header name, the string body of C),
 * `<[^<>\r\n]*>`, a module name with an optional `:` partition, or a partition alone. The
 * alternatives start with different characters; nothing follows them, so the first path wins.
 */
function moduleEnd(text: string, q: number): number {
  const ch = at(text, q);
  if (ch === DQUOTE) return quotedEnd(text, q);
  if (ch === LT) {
    let k = q + 1;
    for (; k < text.length; k++) {
      const d = text.charCodeAt(k);
      if (d === LT || d === GT || d === LF || d === CR) break;
    }
    return at(text, k) === GT ? k + 1 : -1;
  }
  if (ch === COLON) return modNameEnd(text, skipSpace(text, q + 1));
  const e = modNameEnd(text, q);
  if (e < 0) return -1;
  const k = skipSpace(text, e);
  if (at(text, k) !== COLON) return e;
  const p = modNameEnd(text, skipSpace(text, k + 1));
  return p < 0 ? e : p;
}

/**
 * `(\b(?:import|module)\s+)(?:…)` (greedy, lookbehind): jumps from one `import`/`module` to the
 * next (the lookbehind starts there, at `from` or later). `\s+` gives back nothing an
 * alternative could start with.
 */
const moduleName: Matcher = (text, from) => {
  for (let s = nextOfTwo(text, "import", "module", from); s >= 0;) {
    if (wordStart(text, s) && isSpace(at(text, s + 6))) {
      const q = skipSpace(text, s + 6);
      const end = moduleEnd(text, q);
      if (end >= 0) return { index: q, length: end - q };
    }
    s = nextOfTwo(text, "import", "module", s + 1);
  }
  return null;
};

/** `^[<"][\s\S]+` (inside a module): the whole text, from 0 only. */
const moduleString: Matcher = (text, from) => {
  const ch = at(text, 0);
  return from === 0 && (ch === LT || ch === DQUOTE) && text.length > 1
    ? { index: 0, length: text.length }
    : null;
};

// ----------------------------------------------------------------------------------- raw strings

/**
 * `R"([^()\\ ]{0,16})\([\s\S]*?\)\1"` (greedy): no `\b` before the `R`. The delimiter is the run
 * of characters other than `(`, `)`, `\` and space after `R"` (at most 16), and a `(` has to
 * follow it (a shorter delimiter would be followed by one of the run's characters). The lazy body
 * ends at the first `)` + delimiter + `"`. Jumps from `R"` to `R"`; the close by lookup.
 */
const rawString: Matcher = (text, from) => {
  const n = text.length;
  for (let r = nextOccurrence(text, 'R"', from); r >= 0; r = nextOccurrence(text, 'R"', r + 1)) {
    let k = r + 2;
    const limit = Math.min(n, k + 16);
    for (; k < limit; k++) {
      const ch = text.charCodeAt(k);
      if (ch === LPAREN || ch === RPAREN || ch === BACKSLASH || ch === SPACE) break;
    }
    if (at(text, k) !== LPAREN) continue;
    const delimiter = text.slice(r + 2, k);
    const close = nextOccurrence(text, ")" + delimiter + '"', k + 1);
    if (close < 0) continue;
    return { index: r, length: close + delimiter.length + 2 - r };
  }
  return null;
};

// ---------------------------------------------------------------------------------- base clause

/** `[^;{}"'\s]`: a character of a base clause's run. */
function isBaseChar(ch: number): boolean {
  return (
    ch >= 0 &&
    ch !== SEMI &&
    ch !== LBRACE &&
    ch !== RBRACE &&
    ch !== DQUOTE &&
    ch !== SQUOTE &&
    !isSpace(ch)
  );
}

/**
 * The end of `[^;{}"'\s]+(?:\s+[^;{}"'\s]+)*` from `k` (a run's character): runs separated by
 * spaces, as many as there are. Memoized (the end doesn't depend on where it started: `class a :`
 * repeated would scan to the end of the text from each one).
 */
function baseRunsEnd(text: string, k: number): number {
  return memoized(memo(text, "cpp-base-clause"), k, (i) => {
    let e = i + 1;
    while (isBaseChar(at(text, e))) e++;
    const w = skipSpace(text, e);
    return w > e && isBaseChar(at(text, w)) ? w : { done: e };
  });
}

/**
 * `(\b(?:class|struct)\s+\w+\s*:\s*)[^;{}"'\s]+(?:\s+[^;{}"'\s]+)*(?=\s*[;{])` (greedy,
 * lookbehind). Each quantifier of the lookbehind takes all it can (giving back leaves a character
 * the next part can't start with). The lookahead can only hold after the last run (after an
 * earlier one, spaces and a run's character follow), so the runs are all of them, and the clause
 * matches if `;` or `{` comes after them and spaces.
 */
const baseClause: Matcher = (text, from) => {
  for (let s = nextOfTwo(text, "class", "struct", from); s >= 0;) {
    const k = s + (text.charCodeAt(s) === 0x63 ? 5 : 6);
    // a match: the next candidate is past it anyway
    const m = wordStart(text, s) && isSpace(at(text, k)) ? baseClauseAt(text, k) : null;
    if (m) return m;
    s = nextOfTwo(text, "class", "struct", s + 1);
  }
  return null;
};

/** The base clause after `class`/`struct` and the space at `k`, or null. */
function baseClauseAt(text: string, k: number): Match | null {
  const w = skipSpace(text, k);
  const e = wordEnd(text, w);
  if (e === w) return null;
  const colon = skipSpace(text, e);
  if (at(text, colon) !== COLON) return null;
  const b = skipSpace(text, colon + 1);
  if (!isBaseChar(at(text, b))) return null;
  const end = baseRunsEnd(text, b);
  const after = at(text, skipSpace(text, end));
  return after === SEMI || after === LBRACE ? { index: b, length: end - b } : null;
}

/**
 * `\b[a-z_]\w*\b(?!\s*::)` (`i`; base-clause's own `class-name`): a whole word (only its end is
 * a `\b`) that starts with a letter or `_` and isn't followed by `::` after spaces.
 */
const baseClassName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const ch = text.charCodeAt(s);
    if (!isWord(ch)) continue;
    const e = wordEnd(text, s + 1);
    if (isNameStart(ch) && wordStart(text, s) && !text.startsWith("::", skipSpace(text, e)))
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

const CLASS_INTRODUCERS = ["class", "concept", "enum", "struct", "typename"];

/**
 * `(\b(?:class|concept|enum|struct|typename)\s+)(?!\b<keyword>\b)\w+` (lookbehind): one of the
 * five words (a whole word: `\s+` follows), spaces, and a word that isn't a keyword (the
 * lookahead's `\b` after it makes that the whole word); `\w+` takes all of it.
 */
const classNameAfterKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const ch = text.charCodeAt(s);
    if (!isWord(ch)) continue;
    const e = wordEnd(text, s + 1);
    if (wordStart(text, s) && isSpace(at(text, e))) {
      const word = text.slice(s, e);
      if (CLASS_INTRODUCERS.includes(word)) {
        const q = skipSpace(text, e);
        const qe = wordEnd(text, q);
        if (qe > q && !KEYWORD_SET.has(text.slice(q, qe))) return { index: q, length: qe - q };
      }
    }
    s = e - 1;
  }
  return null;
};

/**
 * The word that ends, after spaces, right before `p`: its start, or -1. It has to start at
 * `from` or later with a `\b` (a word that reaches `from` may continue before it), and `first`
 * has to accept its first character. Giving back part of a word leaves a word character where
 * the spaces or the required character should be, so the whole word is the only candidate.
 */
function wordBefore(
  text: string,
  from: number,
  p: number,
  first: (ch: number) => boolean,
): [start: number, end: number] | null {
  let e = p;
  while (e > from && isSpace(text.charCodeAt(e - 1))) e--;
  let s = e;
  while (s > from && isWord(text.charCodeAt(s - 1))) s--;
  if (s === e || !first(text.charCodeAt(s))) return null;
  if (s === from && s > 0 && isWord(text.charCodeAt(s - 1))) return null;
  return [s, e];
}

/** `\s*\w+\s*\(` at `k` (after `::`, with `~` first if `tilde`): whether it holds. */
function memberCallAt(text: string, k: number, tilde: boolean): boolean {
  let i = skipSpace(text, k);
  if (tilde) {
    if (at(text, i) !== TILDE) return false;
    i++;
  }
  if (!isWord(at(text, i))) return false;
  return at(text, skipSpace(text, wordEnd(text, i + 1))) === LPAREN;
}

const isUpper = (ch: number) => ch >= 0x41 && ch <= 0x5a;

/**
 * `\b[A-Z]\w*(?=\s*::\s*\w+\s*\()` and `\b[A-Z_]\w*(?=\s*::\s*~\w+\s*\()` (`i`): a whole word
 * before `::` (after spaces), then a member's call (a destructor's for the second). Jumps from
 * `::` to `::` and walks back to the word (the words before successive `::`s come in order).
 */
function classBeforeMember(first: (ch: number) => boolean, tilde: boolean): Matcher {
  return (text, from) => {
    for (let p = text.indexOf("::", from); p >= 0; p = text.indexOf("::", p + 1)) {
      const w = wordBefore(text, from, p, first);
      if (w && memberCallAt(text, p + 2, tilde)) return { index: w[0], length: w[1] - w[0] };
    }
    return null;
  };
}

/**
 * `<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>` (`levels` 3) or `<(?:[^<>]|<[^<>]*>)*>` (`levels` 2) at
 * the `<` at `p`: the end, or -1. Each character decides the next step (a `<` can only open a
 * group, a `>` only close one), so there is one way to match: brackets nested at most `levels`
 * deep, to the `>` that closes the first.
 */
function anglesEnd(text: string, p: number, levels: number): number {
  let depth = 1;
  for (let i = p + 1; i < text.length; i++) {
    const ch = text.charCodeAt(i);
    if (ch === LT) {
      if (depth === levels) return -1;
      depth++;
    } else if (ch === GT && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * `\b\w+(?=\s*<(?:…)*>\s*::\s*\w+\s*\()`: a whole word, then template arguments (three levels),
 * `::` and a member's call. Jumps from `<` to `<` and walks back to the word.
 */
const classBeforeTemplate: Matcher = (text, from) => {
  for (let p = text.indexOf("<", from); p >= 0; p = text.indexOf("<", p + 1)) {
    const w = wordBefore(text, from, p, isWord);
    if (!w) continue;
    const g = anglesEnd(text, p, 3);
    if (g < 0) continue;
    const k = skipSpace(text, g);
    if (text.startsWith("::", k) && memberCallAt(text, k + 2, false))
      return { index: w[0], length: w[1] - w[0] };
  }
  return null;
};

// ----------------------------------------------------------------------------- generic functions

/** `operator` with the `i` flag. */
function isOperatorWord(text: string, s: number, e: number): boolean {
  if (e - s !== 8) return false;
  for (let k = 0; k < 8; k++)
    if ((text.charCodeAt(s + k) | 0x20) !== "operator".charCodeAt(k)) return false;
  return true;
}

/**
 * `\b(?!operator\b)[a-z_]\w*\s*<(?:[^<>]|<[^<>]*>)*>(?=\s*\()` (`i`): a whole word (not
 * `operator` in any case), template arguments (two levels) and a `(` after spaces. Jumps from
 * `<` to `<` and walks back to the word.
 */
const genericFunction: Matcher = (text, from) => {
  for (let p = text.indexOf("<", from); p >= 0; p = text.indexOf("<", p + 1)) {
    const w = wordBefore(text, from, p, isNameStart);
    if (!w || isOperatorWord(text, w[0], w[1])) continue;
    const g = anglesEnd(text, p, 2);
    if (g >= 0 && at(text, skipSpace(text, g)) === LPAREN) return { index: w[0], length: g - w[0] };
  }
  return null;
};

/** `^\w+` (inside a generic function): the name, from 0 only. */
const genericName: Matcher = (text, from) =>
  from === 0 && isWord(at(text, 0)) ? { index: 0, length: wordEnd(text, 1) } : null;

/** `<[\s\S]+`: from the first `<` with a character after it to the end. */
const genericArguments: Matcher = (text, from) => {
  const p = text.indexOf("<", from);
  return p >= 0 && p + 1 < text.length ? { index: p, length: text.length - p } : null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[\d']` */
function isDigitQ(ch: number): boolean {
  return isDigit(ch) || ch === SQUOTE;
}

/** `[\da-f']` with the `i` flag. */
function isHexQ(ch: number): boolean {
  return isDigitQ(ch) || (ch >= 0x41 && ch <= 0x46) || (ch >= 0x61 && ch <= 0x66);
}

function runEnd(text: string, i: number, accept: (ch: number) => boolean): number {
  while (accept(at(text, i))) i++;
  return i;
}

/** `(?:x[+-]?[\d']+)?` (`i`) at `i` for the exponent letter `x` (lower case): its end. */
function exponentEnd(text: string, i: number, letter: number): number {
  if ((at(text, i) | 0x20) !== letter) return i;
  let k = i + 1;
  const sign = at(text, k);
  if (sign === 0x2b || sign === 0x2d) k++;
  if (!isDigitQ(at(text, k))) return i;
  return runEnd(text, k + 1, isDigitQ);
}

/** `[ful]{0,4}` (`i`) at `i`: its end. */
function suffixEnd(text: string, i: number): number {
  for (let k = 0; k < 4; k++) {
    const ch = at(text, i) | 0x20;
    if (ch !== 0x66 && ch !== 0x75 && ch !== 0x6c) break;
    i++;
  }
  return i;
}

/**
 * A number at `s`, where `\b` holds and a digit or `'` is: binary (`0b` and at least one of
 * `[01']`), hex (`0x` and digits, or `.` and digits), else decimal (`[\d']+` always matches).
 */
function numberAt(text: string, s: number): Match {
  if (text.charCodeAt(s) === 0x30) {
    const x = at(text, s + 1) | 0x20;
    if (x === 0x62) {
      const k = runEnd(text, s + 2, (ch) => ch === 0x30 || ch === 0x31 || ch === SQUOTE);
      if (k > s + 2) return { index: s, length: suffixEnd(text, k) - s };
    } else if (x === 0x78) {
      let k = s + 2;
      let hex = false;
      if (isHexQ(at(text, k))) {
        k = runEnd(text, k + 1, isHexQ);
        if (at(text, k) === DOT) k = runEnd(text, k + 1, isHexQ);
        hex = true;
      } else if (at(text, k) === DOT && isHexQ(at(text, k + 1))) {
        k = runEnd(text, k + 2, isHexQ);
        hex = true;
      }
      if (hex) return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x70)) - s };
    }
  }
  let k = runEnd(text, s + 1, isDigitQ);
  if (at(text, k) === DOT) k = runEnd(text, k + 1, isDigitQ);
  return { index: s, length: suffixEnd(text, exponentEnd(text, k, 0x65)) - s };
}

/**
 * `(?:\b0b[01']+|\b0x(?:…)(?:p[+-]?[\d']+)?|(?:\b[\d']+(?:\.[\d']*)?|\B\.[\d']+)(?:e[+-]?[\d']+)?)[ful]{0,4}`
 * (`i`, greedy). `'` is no word character, so `\b` holds before a `'` that follows a word: `a'`
 * has the number `'`, and a digit after `'` starts one. A `.` starts one with `[\d']` after it
 * and no word character before it (`\B`). Everything after is optional and nothing follows, so
 * the greedy path is the one taken.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    const afterWord = i > 0 && isWord(text.charCodeAt(i - 1));
    if (isWord(ch)) {
      if (isDigit(ch) && !afterWord) return numberAt(text, i);
      // past the word: no `\b` inside it (the character after it is looked at next)
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (ch === SQUOTE && afterWord) return numberAt(text, i);
    if (ch === DOT && !afterWord && isDigitQ(at(text, i + 1))) {
      const k = exponentEnd(text, runEnd(text, i + 2, isDigitQ), 0x65);
      return { index: i, length: suffixEnd(text, k) - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/**
 * `>>=?|<<=?|->|--|\+\+|&&|\|\||[?:~]|<=>|[-+*\/%&|^!=<>]=?` at `i`: the length, or 0 (the
 * alternatives in order for each first character).
 */
function operatorLength(text: string, i: number): number {
  const ch = text.charCodeAt(i);
  const d = at(text, i + 1);
  switch (ch) {
    case LT:
      if (d === LT) return at(text, i + 2) === 0x3d ? 3 : 2;
      if (d === 0x3d) return at(text, i + 2) === GT ? 3 : 2;
      return 1;
    case GT:
      if (d === GT) return at(text, i + 2) === 0x3d ? 3 : 2;
      return d === 0x3d ? 2 : 1;
    case 0x2d: // -
      return d === GT || d === ch || d === 0x3d ? 2 : 1;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return d === ch || d === 0x3d ? 2 : 1;
    case 0x3f: // ?
    case COLON:
    case TILDE:
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return d === 0x3d ? 2 : 1;
    default:
      return 0;
  }
}

/** The operator pattern: a symbol, or a whole word that is an alternative operator (`and`, …). */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const ch = text.charCodeAt(i);
    if (isWord(ch)) {
      const e = wordEnd(text, i + 1);
      if (wordStart(text, i) && OPERATOR_WORDS.has(text.slice(i, e)))
        return { index: i, length: e - i };
      i = e - 1;
      continue;
    }
    const length = operatorLength(text, i);
    if (length > 0) return { index: i, length };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** C++'s own matchers, for the languages built on it. */
export const cppMatchers = {
  module: moduleName,
  moduleString,
  rawString,
  baseClause,
  baseClassName,
  classNameAfterKeyword,
  classBeforeMember: classBeforeMember(isUpper, false),
  classBeforeDestructor: classBeforeMember(isNameStart, true),
  classBeforeTemplate,
  genericFunction,
  genericName,
  genericArguments,
  typeOpenclHostCpp: words(OPENCL_HOST_CPP_TYPES),
  keyword: words(CPP_KEYWORDS),
  number,
  doubleColon: literal("::"),
  operator,
  boolean: clikeMatchers.boolean,
};

const m = cppMatchers;

const commentPattern: Pattern = { match: c.comment, greedy: true };
const charPattern: Pattern = { match: c.char, greedy: true };
const stringPattern: Pattern = { match: c.string, greedy: true };

/** C's macro, with `expression` tokenized as `expression`. */
function macroPattern(expression: Grammar): Pattern {
  return {
    match: c.macro,
    greedy: true,
    alias: "property",
    inside: {
      string: [{ match: c.includePath }, stringPattern],
      char: charPattern,
      comment: commentPattern,
      "macro-name": [{ match: c.macroName }, { match: c.macroFunctionName, alias: "function" }],
      directive: { match: c.directive, alias: "keyword" },
      "directive-hash": { match: c.directiveHash },
      punctuation: { match: c.macroPunctuation },
      expression: { match: c.expression, inside: expression },
    },
  };
}

const modulePattern: Pattern = {
  match: m.module,
  greedy: true,
  inside: {
    string: { match: m.moduleString },
    operator: { match: literal(":") },
    punctuation: { match: literal(".") },
  },
};
const rawStringPattern: Pattern = { match: m.rawString, greedy: true, alias: "string" };
const classNamePatterns: Pattern[] = [
  { match: m.classNameAfterKeyword },
  { match: m.classBeforeMember },
  { match: m.classBeforeDestructor },
  { match: m.classBeforeTemplate },
];

/** `generic-function`, with the arguments tokenized as `args`. */
function genericFunctionPattern(args: Grammar): Pattern {
  return {
    match: m.genericFunction,
    inside: {
      function: { match: m.genericName },
      generic: { match: m.genericArguments, alias: "class-name", inside: args },
    },
  };
}

const numberPattern: Pattern = { match: m.number, greedy: true };

/** C++ as base-clause's copy of it has it: what prism-cpp.js made, before the other components. */
const cppCopy: Grammar = {
  comment: commentPattern,
  char: charPattern,
  // macro and generic-function below: they refer to this grammar
  macro: undefined,
  module: modulePattern,
  "raw-string": rawStringPattern,
  string: stringPattern,
  "class-name": classNamePatterns,
  "generic-function": undefined,
  keyword: { match: m.keyword },
  constant: { match: c.constant },
  function: { match: c.function },
  number: numberPattern,
  "double-colon": { match: m.doubleColon, alias: "punctuation" },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: m.boolean },
};
const copyMacro = macroPattern(cppCopy);
const copyGenericFunction = genericFunctionPattern(cppCopy);
cppCopy.macro = copyMacro;
cppCopy["generic-function"] = copyGenericFunction;

/** base-clause's inside: the copy with its own `class-name` before `double-colon`. */
const baseClauseInside: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: copyMacro,
  module: modulePattern,
  "raw-string": rawStringPattern,
  string: stringPattern,
  "generic-function": copyGenericFunction,
  keyword: { match: m.keyword },
  constant: { match: c.constant },
  function: { match: c.function },
  number: numberPattern,
  "class-name": { match: m.baseClassName },
  "double-colon": { match: m.doubleColon, alias: "punctuation" },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: m.boolean },
};

export const cpp: Grammar = {
  comment: commentPattern,
  char: charPattern,
  macro: undefined,
  module: modulePattern,
  "raw-string": rawStringPattern,
  string: stringPattern,
  "base-clause": {
    match: m.baseClause,
    greedy: true,
    inside: baseClauseInside,
  },
  "class-name": classNamePatterns,
  "generic-function": undefined,
  "type-opencl-host": { match: c.typeOpenclHost, alias: "keyword" },
  "boolean-opencl-host": { match: c.booleanOpenclHost, alias: "boolean" },
  "constant-opencl-host": { match: c.constantOpenclHost, alias: "constant" },
  "function-opencl-host": { match: c.functionOpenclHost, alias: "function" },
  "type-opencl-host-cpp": { match: m.typeOpenclHostCpp, alias: "keyword" },
  keyword: { match: m.keyword },
  constant: { match: c.constant },
  "parallel-keyword": { match: c.parallelKeyword, alias: "keyword" },
  function: { match: c.function },
  number: numberPattern,
  "double-colon": { match: m.doubleColon, alias: "punctuation" },
  operator: { match: m.operator },
  punctuation: { match: c.punctuation },
  boolean: { match: m.boolean },
};
// a macro's expression and a generic function's arguments are C++ again
cpp.macro = macroPattern(cpp);
cpp["generic-function"] = genericFunctionPattern(cpp);

export const definition: LanguageDefinition = { prism: "cpp", grammar: cpp };
