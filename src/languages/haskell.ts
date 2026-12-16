// Haskell as Obsidian has it: prism-haskell.js (no other component changes it, no hook). Token
// types in Obsidian's order. `string` and the infix `operator[0]` are greedy.
import {
  at,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { literal, oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DOT = 0x2e;
const QUOTE = 0x27; // '
const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const BACKTICK = 0x60;

/** `[-!#$%*+=?&@|~.:<>^\\\/]`: Haskell's symbol characters as prism-haskell.js has them. */
const SYMBOL = new Uint8Array(128);
for (const ch of "-!#$%*+=?&@|~.:<>^\\/") SYMBOL[ch.charCodeAt(0)] = 1;
const isSymbol = (c: number) => c >= 0 && c < 128 && SYMBOL[c] === 1;

const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
/** `[_a-z]` */
const isLowerStart = (c: number) => (c >= 0x61 && c <= 0x7a) || c === 0x5f;
/** `[\w']` */
const isNamePart = (c: number) => c === QUOTE || (c >= 0 && isWord(c));

/** The end of the `[\w']*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNamePart(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\w*` run that starts at `i`. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** The end of the `\d*` that starts at `i`. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(^|[^SYM])(?:--(?:(?=.)[^SYM].*|$)|\{-[\s\S]*?-\})` (`m`, lookbehind): a line comment whose
 * `--` is followed by a character that is no symbol, or by the end of the line; or a block
 * comment closed by the first `-}` after its `{-` (`{-}` is no comment). The `--` or `{-` must
 * start a line (`^` with `m`: also after `\r`, U+2028, U+2029) or follow a character that is no
 * symbol, at `from` or later.
 */
const comment: Matcher = (text, from) => {
  let dash = nextOccurrence(text, "--", from);
  let brace = nextOccurrence(text, "{-", from);
  while (dash >= 0 || brace >= 0) {
    const isDash = brace < 0 || (dash >= 0 && dash < brace);
    const q = isDash ? dash : brace;
    if (isDash) dash = nextOccurrence(text, "--", q + 1);
    else brace = nextOccurrence(text, "{-", q + 1);
    const ok = isLineStart(text, q) || (q - 1 >= from && !isSymbol(text.charCodeAt(q - 1)));
    if (!ok) continue;
    if (isDash) {
      const c = at(text, q + 2);
      if (c < 0 || isLineTerminator(c)) return { index: q, length: 2 };
      if (isSymbol(c)) continue;
      return { index: q, length: nextLineEnd(text, q + 3) - q };
    }
    const close = nextOccurrence(text, "-}", q + 2);
    if (close >= 0) return { index: q, length: close + 2 - q };
  }
  return null;
};

const NAMED_ESCAPES = [
  "ACK",
  "BEL",
  "BS",
  "CAN",
  "CR",
  "DC1",
  "DC2",
  "DC3",
  "DC4",
  "DEL",
  "DLE",
  "EM",
  "ENQ",
  "EOT",
  "ESC",
  "ETB",
  "ETX",
  "FF",
  "FS",
  "GS",
  "HT",
  "LF",
  "NAK",
  "NUL",
  "RS",
  "SI",
  "SO",
  "SOH",
  "SP",
  "STX",
  "SUB",
  "SYN",
  "US",
  "VT",
];

const isOctal = (c: number) => c >= 0x30 && c <= 0x37;
const isHex = (c: number) => isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46);

/** The end of a run of `ok` characters from `i` (at least one), or -1. */
function runOf(text: string, i: number, ok: (c: number) => boolean): number {
  let e = i;
  while (e < text.length && ok(text.charCodeAt(e))) e++;
  return e > i ? e : -1;
}

/**
 * The escape after the `\` at `i - 1` in a char literal, followed by its closing `'`: the end
 * (after the `'`), or -1. The alternatives start differently (or, among the names, need the `'`
 * right after them), so at most one of them is followed by a `'`: the order doesn't decide.
 */
function charEscapeEnd(text: string, i: number): number {
  const closes = (e: number) => (e >= 0 && at(text, e) === QUOTE ? e + 1 : -1);
  const c = at(text, i);
  if (c < 0) return -1;
  if ("abfnrtv\\\"'&".includes(text[i]!)) return closes(i + 1);
  if (c === 0x5e) {
    const d = at(text, i + 1);
    return isUpper(d) || (d >= 0x40 && d <= 0x5f && d !== 0x5c) ? closes(i + 2) : -1;
  }
  if (isUpper(c)) {
    for (const name of NAMED_ESCAPES) {
      if (text.startsWith(name, i) && at(text, i + name.length) === QUOTE)
        return i + name.length + 1;
    }
    return -1;
  }
  if (isDigit(c)) return closes(digitsEnd(text, i));
  if (c === 0x6f) return closes(runOf(text, i + 1, isOctal));
  if (c === 0x78) return closes(runOf(text, i + 1, isHex));
  return -1;
}

/** `'(?:[^\\']|\\(?:ESCAPE))'` */
const char: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "'", from); q >= 0; q = nextOccurrence(text, "'", q + 1)) {
    const c = at(text, q + 1);
    if (c < 0) return null;
    if (c === BACKSLASH) {
      const end = charEscapeEnd(text, q + 2);
      if (end >= 0) return { index: q, length: end - q };
    } else if (c !== QUOTE && at(text, q + 2) === QUOTE) return { index: q, length: 3 };
  }
  return null;
};

/**
 * `"(?:[^\\"]|\\(?:\S|\s+\\))*"` at `q` (a `"`): the end, or -1. Each unit is forced (a `\`
 * before a space needs the spaces' `\`), and no unit boundary is followed by an unescaped `"`
 * but the last, so the scan has no choices: where it ends from a position doesn't depend on
 * where the string started. Memoized, on the text this one is a fragment of.
 */
function stringEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const n = root.length;
  const e = memoized(memo(root, "haskell-string"), q + 1 + offset, (k) => {
    if (k >= n) return { done: -1 };
    const c = root.charCodeAt(k);
    if (c === DQUOTE) return { done: k + 1 };
    if (c !== BACKSLASH) return k + 1;
    const d = at(root, k + 1);
    if (d < 0) return { done: -1 };
    if (!isSpace(d)) return k + 2;
    const j = skipSpace(root, k + 2);
    return at(root, j) === BACKSLASH ? j + 1 : { done: -1 };
  });
  return e >= 0 && e <= offset + text.length ? e - offset : -1;
}

const string: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    const end = stringEnd(text, q);
    if (end >= 0) return { index: q, length: end - q };
  }
  return null;
};

const KEYWORDS = [
  "case",
  "class",
  "data",
  "deriving",
  "do",
  "else",
  "if",
  "in",
  "infixl",
  "infixr",
  "instance",
  "let",
  "module",
  "newtype",
  "of",
  "primitive",
  "then",
  "type",
  "where",
];

/** `[A-Z][\w']*(?:\.[A-Z][\w']*)*` at `i` (an upper-case letter): the end. */
function moduleNameEnd(text: string, i: number): number {
  let e = nameEnd(text, i + 1);
  while (at(text, e) === DOT && isUpper(at(text, e + 1))) e = nameEnd(text, e + 2);
  return e;
}

/**
 * `import\s+(?:qualified\s+)?Mod(?:\s+as\s+Mod)?(?:\s+hiding\b)?` at `k`: the end, or -1. Each
 * `\s+` is followed by a letter, so it takes all the spaces; after the module name everything
 * is optional, so the greedy choices stand.
 */
function importEnd(text: string, k: number): number {
  if (!text.startsWith("import", k) || !isSpace(at(text, k + 6))) return -1;
  let j = skipSpace(text, k + 7);
  if (text.startsWith("qualified", j) && isSpace(at(text, j + 9))) j = skipSpace(text, j + 10);
  if (!isUpper(at(text, j))) return -1;
  let e = moduleNameEnd(text, j);
  if (isSpace(at(text, e))) {
    const a = skipSpace(text, e + 1);
    if (text.startsWith("as", a) && isSpace(at(text, a + 2))) {
      const b = skipSpace(text, a + 3);
      if (isUpper(at(text, b))) e = moduleNameEnd(text, b);
    }
  }
  if (isSpace(at(text, e))) {
    const h = skipSpace(text, e + 1);
    if (text.startsWith("hiding", h) && !isWord(at(text, h + 6))) e = h + 6;
  }
  return e;
}

/** `(^[\t ]*)import…` (`m`, lookbehind): at a line start at `from` or later. */
const importStatement: Matcher = (text, from) => {
  let p = from;
  if (!isLineStart(text, p)) {
    p = nextLineEnd(text, p) + 1;
  }
  while (p <= text.length) {
    let k = p;
    while (k < text.length && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    const e = importEnd(text, k);
    if (e >= 0) return { index: k, length: e - k };
    if (p >= text.length) break;
    p = nextLineEnd(text, p) + 1;
  }
  return null;
};

const BUILTINS = [
  "abs",
  "acos",
  "acosh",
  "all",
  "and",
  "any",
  "appendFile",
  "approxRational",
  "asTypeOf",
  "asin",
  "asinh",
  "atan",
  "atan2",
  "atanh",
  "basicIORun",
  "break",
  "catch",
  "ceiling",
  "chr",
  "compare",
  "concat",
  "concatMap",
  "const",
  "cos",
  "cosh",
  "curry",
  "cycle",
  "decodeFloat",
  "denominator",
  "digitToInt",
  "div",
  "divMod",
  "drop",
  "dropWhile",
  "either",
  "elem",
  "encodeFloat",
  "enumFrom",
  "enumFromThen",
  "enumFromThenTo",
  "enumFromTo",
  "error",
  "even",
  "exp",
  "exponent",
  "fail",
  "filter",
  "flip",
  "floatDigits",
  "floatRadix",
  "floatRange",
  "floor",
  "fmap",
  "foldl",
  "foldl1",
  "foldr",
  "foldr1",
  "fromDouble",
  "fromEnum",
  "fromInt",
  "fromInteger",
  "fromIntegral",
  "fromRational",
  "fst",
  "gcd",
  "getChar",
  "getContents",
  "getLine",
  "group",
  "head",
  "id",
  "inRange",
  "index",
  "init",
  "intToDigit",
  "interact",
  "ioError",
  "isAlpha",
  "isAlphaNum",
  "isAscii",
  "isControl",
  "isDenormalized",
  "isDigit",
  "isHexDigit",
  "isIEEE",
  "isInfinite",
  "isLower",
  "isNaN",
  "isNegativeZero",
  "isOctDigit",
  "isPrint",
  "isSpace",
  "isUpper",
  "iterate",
  "last",
  "lcm",
  "length",
  "lex",
  "lexDigits",
  "lexLitChar",
  "lines",
  "log",
  "logBase",
  "lookup",
  "map",
  "mapM",
  "mapM_",
  "max",
  "maxBound",
  "maximum",
  "maybe",
  "min",
  "minBound",
  "minimum",
  "mod",
  "negate",
  "not",
  "notElem",
  "null",
  "numerator",
  "odd",
  "or",
  "ord",
  "otherwise",
  "pack",
  "pi",
  "pred",
  "primExitWith",
  "print",
  "product",
  "properFraction",
  "putChar",
  "putStr",
  "putStrLn",
  "quot",
  "quotRem",
  "range",
  "rangeSize",
  "read",
  "readDec",
  "readFile",
  "readFloat",
  "readHex",
  "readIO",
  "readInt",
  "readList",
  "readLitChar",
  "readLn",
  "readOct",
  "readParen",
  "readSigned",
  "reads",
  "readsPrec",
  "realToFrac",
  "recip",
  "rem",
  "repeat",
  "replicate",
  "return",
  "reverse",
  "round",
  "scaleFloat",
  "scanl",
  "scanl1",
  "scanr",
  "scanr1",
  "seq",
  "sequence",
  "sequence_",
  "show",
  "showChar",
  "showInt",
  "showList",
  "showLitChar",
  "showParen",
  "showSigned",
  "showString",
  "shows",
  "showsPrec",
  "significand",
  "signum",
  "sin",
  "sinh",
  "snd",
  "sort",
  "span",
  "splitAt",
  "sqrt",
  "subtract",
  "succ",
  "sum",
  "tail",
  "take",
  "takeWhile",
  "tan",
  "tanh",
  "threadToIOResult",
  "toEnum",
  "toInt",
  "toInteger",
  "toLower",
  "toRational",
  "toUpper",
  "truncate",
  "uncurry",
  "undefined",
  "unlines",
  "until",
  "unwords",
  "unzip",
  "unzip3",
  "userError",
  "words",
  "writeFile",
  "zip",
  "zip3",
  "zipWith",
  "zipWith3",
];

/** `e[+-]?\d+` (`i`) at `i`: the end, or -1. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let j = i + 1;
  const s = at(text, j);
  if (s === 0x2b || s === 0x2d) j++;
  return isDigit(at(text, j)) ? digitsEnd(text, j + 1) : -1;
}

/**
 * `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0o[0-7]+|0x[0-9a-f]+)\b` (`i`) at `s` (a digit after a
 * non-word character): the end, or -1. The closing `\b` backtracks: a shorter digit run is
 * followed by a digit, so only the ends of whole runs can be followed by a non-word character,
 * tried in the regex's order (fraction and exponent, fraction, exponent, neither; then octal,
 * then hex).
 */
function numberEnd(text: string, s: number): number {
  const ends = (e: number) => e >= 0 && !isWord(at(text, e));
  const d = digitsEnd(text, s + 1);
  if (at(text, d) === DOT && isDigit(at(text, d + 1))) {
    const f = digitsEnd(text, d + 2);
    const x = exponentEnd(text, f);
    if (ends(x)) return x;
    if (ends(f)) return f;
  }
  const x = exponentEnd(text, d);
  if (ends(x)) return x;
  if (ends(d)) return d;
  if (text.charCodeAt(s) === 0x30) {
    const k = at(text, s + 1);
    if (k === 0x6f || k === 0x4f) {
      const e = runOf(text, s + 2, isOctal);
      if (ends(e)) return e;
    }
    if (k === 0x78 || k === 0x58) {
      const e = runOf(text, s + 2, isHex);
      if (ends(e)) return e;
    }
  }
  return -1;
}

const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, s - 1))) {
      const end = numberEnd(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
    // no `\b` inside a word
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

/** `` `(?:[A-Z][\w']*\.)*[_a-z][\w']*` `` (greedy): each part is forced, so no choices. */
const infix: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "`", from); q >= 0; q = nextOccurrence(text, "`", q + 1)) {
    let k = q + 1;
    while (isUpper(at(text, k))) {
      const e = nameEnd(text, k + 1);
      if (at(text, e) !== DOT) break;
      k = e + 1;
    }
    if (!isLowerStart(at(text, k))) continue;
    const e = nameEnd(text, k + 1);
    if (at(text, e) === BACKTICK) return { index: q, length: e + 1 - q };
  }
  return null;
};

/** `(\s)\.(?=\s)` (lookbehind) */
const composition: Matcher = (text, from) => {
  for (let q = text.indexOf(".", from + 1); q >= 0; q = text.indexOf(".", q + 1)) {
    if (isSpace(text.charCodeAt(q - 1)) && isSpace(at(text, q + 1))) return { index: q, length: 1 };
  }
  return null;
};

/** `[SYM without .][SYM]*|\.[SYM]+` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isSymbol(c) || (c === DOT && !isSymbol(at(text, s + 1)))) continue;
    let e = s + 1;
    while (e < text.length && isSymbol(text.charCodeAt(e))) e++;
    return { index: s, length: e - s };
  }
  return null;
};

/** Parts of a chain walked in the fragment itself before the walk goes on in its whole text. */
const LOCAL_PARTS = 64;

/**
 * Where `(?:[A-Z][\w']*\.)*` stops from the upper-case letter at `p`, in `text`: the start of the
 * first part that isn't an upper-case name followed by a `.`. Walked in the fragment first: a
 * walk in the whole text would scan past the fragment's end (a fragment `T` of `T'T'T'…`, cut by
 * char literals, would scan the rest of the text each time). A long chain doesn't depend on
 * where it started (a start inside a part, after a `'`, ends that part where the part does), so
 * after `LOCAL_PARTS` parts the walk goes on memoized, on the text this one is a fragment of: a
 * pattern that isn't greedy cuts new fragments after every match, and a chain can cross many of
 * them (`A.A'b.A'b.…`: each `b` is a match). In a fragment that ends inside the chain, the chain
 * stops at the last part that starts in the fragment.
 */
function chainEnd(text: string, p: number): number {
  let k = p;
  for (let parts = 0; parts < LOCAL_PARTS; parts++) {
    if (!isUpper(at(text, k))) return k;
    const e = nameEnd(text, k + 1);
    if (at(text, e) !== DOT) return k;
    k = e + 1;
  }
  const [root, offset] = located(text);
  const n = root.length;
  const l =
    memoized(memo(root, "haskell-chain"), k + offset, (q) => {
      if (q >= n || !isUpper(root.charCodeAt(q))) return { done: q };
      const e = nameEnd(root, q + 1);
      return at(root, e) === DOT ? e + 1 : { done: q };
    }) - offset;
  if (l <= text.length) return l;
  // the fragment ends inside the chain: every `.` in it before the end follows a part
  for (let d = text.length - 1; d >= k; d--) if (text.charCodeAt(d) === DOT) return d + 1;
  return k;
}

/**
 * `\b(?:[A-Z][\w']*\.)*[_a-z][\w']*`: giving back a part of the chain puts an upper-case letter
 * where `[_a-z]` is needed, so only the whole chain can be followed by the name. When it isn't,
 * every later start in the chain ends at the same place (and fails too), except a lower-case
 * letter after a `'` (a `\b`): the search goes on from there or from the chain's end.
 */
const hvariable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n;) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) {
      s++;
      continue;
    }
    if (!isWord(at(text, s - 1))) {
      if (isLowerStart(c)) return { index: s, length: nameEnd(text, s + 1) - s };
      if (isUpper(c)) {
        const l = chainEnd(text, s);
        const d = at(text, l);
        if (isLowerStart(d)) return { index: s, length: nameEnd(text, l + 1) - s };
        const partEnd = isUpper(d) ? nameEnd(text, l + 1) : l;
        for (let t = s + 1; t + 1 < partEnd; t++) {
          if (text.charCodeAt(t) === QUOTE && isLowerStart(text.charCodeAt(t + 1)))
            return { index: t + 1, length: nameEnd(text, t + 2) - t - 1 };
        }
        s = Math.max(partEnd, s + 1);
        continue;
      }
    }
    s = wordsEnd(text, s + 1);
  }
  return null;
};

/**
 * `\b(?:[A-Z][\w']*\.)*[A-Z][\w']*`: the whole chain and an upper-case name after it, or, without
 * one, the chain giving its last part back (the match ends before its last `.`).
 */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isUpper(c) && !isWord(at(text, s - 1))) {
      const l = chainEnd(text, s);
      const end = isUpper(at(text, l)) ? nameEnd(text, l + 1) : l - 1;
      return { index: s, length: end - s };
    }
    s = wordsEnd(text, s + 1) - 1;
  }
  return null;
};

/** Haskell's matchers (PureScript extends Haskell and reuses them). */
export const haskellMatchers = {
  comment,
  char,
  string,
  number,
  infix,
  operator,
  hvariable,
  constant,
  moduleNameEnd,
};

const dot = (): Grammar => ({ punctuation: { match: literal(".") } });

export const haskell: Grammar = {
  comment: { match: comment },
  char: { match: char, alias: "string" },
  string: { match: string, greedy: true },
  keyword: { match: words(KEYWORDS) },
  "import-statement": {
    match: importStatement,
    inside: {
      keyword: { match: words(["as", "hiding", "import", "qualified"]) },
      punctuation: { match: literal(".") },
    },
  },
  builtin: { match: words(BUILTINS) },
  number: { match: number },
  operator: [{ match: infix, greedy: true }, { match: composition }, { match: operator }],
  hvariable: { match: hvariable, inside: dot() },
  constant: { match: constant, inside: dot() },
  punctuation: { match: oneOf("{}[];(),.:") },
};

export const definition: LanguageDefinition = { prism: "haskell", grammar: haskell };
