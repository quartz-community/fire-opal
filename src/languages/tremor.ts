// Tremor as Obsidian has it: prism-tremor.js (also `trickle` and `troy`). No other component
// changes it and it has no hook. Token types in Obsidian's order. An interpolation's expression
// is tremor again (the grammar object itself, so the nesting has no fixed depth).
import { at, isBoundary, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { words } from "../core/match";
import type { LanguageDefinition } from "./definition";
import {
  located,
  memo,
  memoized,
  nextBlockClose,
  nextLineEnd,
  nextOccurrence,
} from "../core/textindex";

const QUOTE = 0x22;
const HASH = 0x23;
const BACKSLASH = 0x5c;
const OPEN = 0x7b;
const CLOSE = 0x7d;
const BAR = 0x7c;
const CR = 0x0d;
const LF = 0x0a;

/**
 * A scan memoized on the text `text` is a fragment of: an end inside the fragment is its end,
 * and an end after it, or a failure, is a failure there (every unit the scans take is the same
 * up to the fragment's end, where the fragment's scan fails).
 */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

// ------------------------------------------------------------------------------------- comment

/**
 * `(^|[^\\])(?:\/\*[\s\S]*?\*\/|(?:--|\/\/|#).*)`: a block comment (it needs its `*\/`) or a
 * line comment, at the first opener not after a backslash.
 */
const comment: Matcher = (text, from) => {
  const n = text.length;
  // the openers' next positions, each searched again only once passed
  let block = -2;
  let dashes = -2;
  let slashes = -2;
  let hash = -2;
  const next = (q: number): number => {
    if (block !== -1 && block < q) block = nextOccurrence(text, "/*", q);
    if (dashes !== -1 && dashes < q) dashes = nextOccurrence(text, "--", q);
    if (slashes !== -1 && slashes < q) slashes = nextOccurrence(text, "//", q);
    if (hash !== -1 && hash < q) hash = nextOccurrence(text, "#", q);
    let m = n;
    for (const v of [block, dashes, slashes, hash]) if (v >= 0 && v < m) m = v;
    return m;
  };
  for (let q = next(from); q < n; q = next(q + 1)) {
    // the core starts after the lookbehind's character (at `from` or later), or at 0 (`^`)
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    if (text.startsWith("/*", q)) {
      const close = nextBlockClose(text, q + 2);
      if (close >= 0) return { index: q, length: close + 2 - q };
      continue;
    }
    const end = nextLineEnd(text, q + (text.charCodeAt(q) === HASH ? 1 : 2));
    return { index: q, length: end - q };
  }
  return null;
};

// ------------------------------------------------------------------------- interpolated-string

/**
 * `\\(?:\r\n|[\s\S])` at `k` (a backslash): the end, or -1 at the end of the text. Giving the
 * `\n` back never helps: no unit after it starts with a line feed.
 */
function escapeEnd(text: string, k: number): number {
  if (k + 1 >= text.length) return -1;
  return text.charCodeAt(k + 1) === CR && at(text, k + 2) === LF ? k + 3 : k + 2;
}

/**
 * `"(?:[^"\\\r\n]|\\(?:\r\n|[\s\S]))*"` at `k` (a `"`) on the root text: the end, or -1. The
 * units have no choices, so the first `"` they reach closes it; a CR or LF, or a backslash at the
 * end, fails it.
 */
function innerStringEnd(root: string, k: number): number {
  return memoized(memo(root, "tremor-interpolation-string"), k + 1, (j) => {
    const n = root.length;
    for (;;) {
      if (j >= n) return { done: -1 };
      const c = root.charCodeAt(j);
      if (c === QUOTE) return { done: j + 1 };
      if (c === CR || c === LF) return { done: -1 };
      if (c === BACKSLASH) {
        const e = escapeEnd(root, j);
        return e < 0 ? { done: -1 } : e;
      }
      j++;
    }
  });
}

/**
 * `#\{(?:[^"{}]|\{[^{}]*\}|"…")*\}` at `k` (a `#{`) on the root text: the end, or -1. No unit
 * starts with a `}` and each unit has one way to match, so the first `}` the units reach closes
 * it; a `{` without its `}` (another `{` first, or none) or a string that doesn't close fails it.
 */
function interpolationEndRoot(root: string, k: number): number {
  return memoized(memo(root, "tremor-interpolation"), k + 2, (j) => {
    const n = root.length;
    for (;;) {
      if (j >= n) return { done: -1 };
      const c = root.charCodeAt(j);
      if (c === CLOSE) return { done: j + 1 };
      if (c === OPEN) {
        const o = nextOccurrence(root, "{", j + 1);
        const e = nextOccurrence(root, "}", j + 1);
        if (e < 0 || (o >= 0 && o < e)) return { done: -1 };
        return e + 1;
      }
      if (c === QUOTE) {
        const e = innerStringEnd(root, j);
        return e < 0 ? { done: -1 } : e;
      }
      j++;
    }
  });
}

/** {@link interpolationEndRoot} on `text`, a fragment or a whole text. */
function interpolationEnd(text: string, k: number): number {
  const [root, offset] = located(text);
  return inFragment(interpolationEndRoot(root, k + offset), offset, text.length);
}

/**
 * `"""(?:[^"\\#]|\\[\s\S]|"(?!"")|#(?!\{)|INTERPOLATION)*"""` at `q` (a `"""`): the end, or -1.
 * A `"` is a unit only when no `""` follows it, so the first `"""` the units reach closes it; a
 * backslash at the end, or a `#{` that isn't an interpolation, fails it.
 */
function tripleEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "tremor-triple-string"), q + 3 + offset, (j) => {
    const n = root.length;
    for (;;) {
      if (j >= n) return { done: -1 };
      const c = root.charCodeAt(j);
      if (c === QUOTE) {
        if (at(root, j + 1) === QUOTE && at(root, j + 2) === QUOTE) return { done: j + 3 };
        return j + 1;
      }
      if (c === BACKSLASH) return j + 1 < n ? j + 2 : { done: -1 };
      if (c === HASH) {
        if (at(root, j + 1) !== OPEN) return j + 1;
        const e = interpolationEndRoot(root, j);
        return e < 0 ? { done: -1 } : e;
      }
      j++;
    }
  });
  return inFragment(e, offset, text.length);
}

/**
 * `"(?:[^"\\\r\n#]|\\(?:\r\n|[\s\S])|#(?!\{)|INTERPOLATION)*"` at `q` (a `"`): the end, or -1.
 * No unit starts with a `"`, so the first `"` the units reach closes it; a CR or LF (not U+2028),
 * a backslash at the end, or a `#{` that isn't an interpolation fails it.
 */
function singleEnd(text: string, q: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "tremor-single-string"), q + 1 + offset, (j) => {
    const n = root.length;
    for (;;) {
      if (j >= n) return { done: -1 };
      const c = root.charCodeAt(j);
      if (c === QUOTE) return { done: j + 1 };
      if (c === CR || c === LF) return { done: -1 };
      if (c === BACKSLASH) {
        const e = escapeEnd(root, j);
        return e < 0 ? { done: -1 } : e;
      }
      if (c === HASH) {
        if (at(root, j + 1) !== OPEN) return j + 1;
        const e = interpolationEndRoot(root, j);
        return e < 0 ? { done: -1 } : e;
      }
      j++;
    }
  });
  return inFragment(e, offset, text.length);
}

/**
 * `(^|[^\\])(?:"""…"""|"…")` (greedy): at the first `"` not after a backslash where the triple
 * string (tried first) or the single one matches. An unclosed `"""` is the empty string `""`.
 */
const interpolatedString: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    if (q === 0 ? from !== 0 : q - 1 < from || text.charCodeAt(q - 1) === BACKSLASH) continue;
    if (at(text, q + 1) === QUOTE && at(text, q + 2) === QUOTE) {
      const e = tripleEnd(text, q);
      if (e >= 0) return { index: q, length: e - q };
    }
    const e = singleEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `#\{(?:[^"{}]|\{[^{}]*\}|"…")*\}`: the first `#{` that starts an interpolation. */
const interpolation: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#{", from); q >= 0; q = nextOccurrence(text, "#{", q + 1)) {
    const e = interpolationEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `^#\{|\}$` */
const interpolationPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#{")) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text.charCodeAt(last) === CLOSE ? { index: last, length: 1 } : null;
};

/** `[\s\S]+` */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ------------------------------------------------------------------------------------ extractor

/** `[a-z_]` (i flag, no u: ASCII letters only) */
const isNameStartI = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `(?:[^\r\n\\|]|\\(?:\r\n|[\s\S]))*\|` after the `|` at `p`: the end, or -1. The first `|` the
 * units reach closes it; a CR or LF (not U+2028) or a backslash at the end fails it.
 */
function extractorEnd(text: string, p: number): number {
  return memoized(memo(text, "tremor-extractor"), p + 1, (j) => {
    const n = text.length;
    for (;;) {
      if (j >= n) return { done: -1 };
      const c = text.charCodeAt(j);
      if (c === BAR) return { done: j + 1 };
      if (c === CR || c === LF) return { done: -1 };
      if (c === BACKSLASH) {
        const e = escapeEnd(text, j);
        return e < 0 ? { done: -1 } : e;
      }
      j++;
    }
  });
}

/**
 * `\b[a-z_]\w*\|(?:[^\r\n\\|]|\\(?:\r\n|[\s\S]))*\|` (i flag, greedy). A match starts at a word
 * run's start (the only `\b` in it) and `\w*` takes the whole run, so the run must end at a `|`:
 * found from the `|`, going back over the run.
 */
const extractor: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "|", from + 1); p >= 0; p = nextOccurrence(text, "|", p + 1)) {
    let w = p;
    while (w > 0 && isWord(text.charCodeAt(w - 1))) w--;
    if (w === p || w < from || !isNameStartI(text.charCodeAt(w))) continue;
    const e = extractorEnd(text, p);
    if (e >= 0) return { index: w, length: e - w };
  }
  return null;
};

/** `(^re)\|[\s\S]+` (lookbehind): no i flag, so only a lower-case `re`. */
const extractorRegex: Matcher = (text, from) =>
  from === 0 && text.startsWith("re|") && text.length > 3
    ? { index: 2, length: text.length - 2 }
    : null;

/** `^\w+` */
const extractorFunction: Matcher = (text, from) => {
  if (from !== 0) return null;
  let e = 0;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > 0 ? { index: 0, length: e } : null;
};

/** `\|[\s\S]+`: the first `|`, if anything follows it. */
const extractorValue: Matcher = (text, from) => {
  const p = text.indexOf("|", from);
  return p >= 0 && p + 1 < text.length ? { index: p, length: text.length - p } : null;
};

// ----------------------------------------------------------------------------------- identifier

/** `` `[^`]*` `` (greedy) */
const identifier: Matcher = (text, from) => {
  const q = nextOccurrence(text, "`", from);
  if (q < 0) return null;
  const e = nextOccurrence(text, "`", q + 1);
  return e < 0 ? null : { index: q, length: e + 1 - q };
};

// ------------------------------------------------------------------------------------- function

/** `[a-z_]` (no i flag) */
const isLowerNameStart = (c: number) => (c >= 0x61 && c <= 0x7a) || c === 0x5f;

/**
 * `\b[a-z_]\w*(?=\s*(?:::\s*<|\())\b`: a word run that starts with `[a-z_]`, whole (giving a
 * word character back leaves a word character where the lookahead needs `:` or `(`), before
 * `(` or `::` and `<`, spaces allowed.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    if (isLowerNameStart(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      let k = skipSpace(text, e);
      const d = at(text, k);
      if (d === 0x28) return { index: s, length: e - s };
      if (d === 0x3a && at(text, k + 1) === 0x3a) {
        k = skipSpace(text, k + 2);
        if (at(text, k) === 0x3c) return { index: s, length: e - s };
      }
    }
    s = e - 1;
  }
  return null;
};

// --------------------------------------------------------------------------- keyword, boolean

const keyword = words([
  "args",
  "as",
  "by",
  "case",
  "config",
  "connect",
  "connector",
  "const",
  "copy",
  "create",
  "default",
  "define",
  "deploy",
  "drop",
  "each",
  "emit",
  "end",
  "erase",
  "event",
  "flow",
  "fn",
  "for",
  "from",
  "group",
  "having",
  "insert",
  "into",
  "intrinsic",
  "let",
  "links",
  "match",
  "merge",
  "mod",
  "move",
  "of",
  "operator",
  "patch",
  "pipeline",
  "recur",
  "script",
  "select",
  "set",
  "sliding",
  "state",
  "stream",
  "to",
  "tumbling",
  "update",
  "use",
  "when",
  "where",
  "window",
  "with",
]);

/** An ASCII letter in lower case (`i` without `u` folds only ASCII letters). */
function lower(c: number): number {
  return c >= 0x41 && c <= 0x5a ? c + 0x20 : c;
}

function startsWithI(text: string, word: string, i: number): boolean {
  if (i + word.length > text.length) return false;
  for (let k = 0; k < word.length; k++) {
    if (lower(text.charCodeAt(i + k)) !== word.charCodeAt(k)) return false;
  }
  return true;
}

/** `\b(?:false|null|true)\b` (i flag) */
const boolean: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    if (s === 0 || !isWord(text.charCodeAt(s - 1))) {
      for (const w of ["false", "null", "true"]) {
        if (startsWithI(text, w, s) && isBoundary(text, s + w.length))
          return { index: s, length: w.length };
      }
    }
    // past the word: no boundary inside it
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// --------------------------------------------------------------------------------------- number

const isHex = (c: number) =>
  isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46) || c === 0x5f;
const isBin = (c: number) => c === 0x30 || c === 0x31 || c === 0x5f;
const isDigitOr_ = (c: number) => isDigit(c) || c === 0x5f;

function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][+-]?[\d_]+)?` at `i`: its end, or -1 if there is none. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return -1;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  const e = runEnd(text, k, isDigitOr_);
  return e > k ? e : -1;
}

/** Number alternatives at `s` (a digit at a `\b`): the end, or -1. */
function numberAt(text: string, s: number): number {
  const c = text.charCodeAt(s);
  if (c === 0x30) {
    const x = at(text, s + 1);
    if (x === 0x62) {
      const e = runEnd(text, s + 2, isBin);
      if (!isWord(at(text, e))) return e;
    } else if (x === 0x78) {
      const e = runEnd(text, s + 2, isHex);
      if (!isWord(at(text, e))) return e;
    }
  }
  // \d[\d_]*(?:\.\d[\d_]*)?(?:[Ee][+-]?[\d_]+)?\b: inside a run of word characters there is no
  // \b, so only the longest fraction and exponent, or none of them, can end at one
  const i1 = runEnd(text, s + 1, isDigitOr_);
  if (at(text, i1) === 0x2e && isDigit(at(text, i1 + 1))) {
    const f = runEnd(text, i1 + 2, isDigitOr_);
    const x = exponentEnd(text, f);
    if (x >= 0 && !isWord(at(text, x))) return x;
    if (!isWord(at(text, f))) return f;
  }
  const x = exponentEnd(text, i1);
  if (x >= 0 && !isWord(at(text, x))) return x;
  if (!isWord(at(text, i1))) return i1;
  return -1;
}

/** `\b(?:0b[01_]*|0x[0-9a-fA-F_]*|\d[\d_]*(?:\.\d[\d_]*)?(?:[Ee][+-]?[\d_]+)?)\b` */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isDigit(c) && (s === 0 || !isWord(text.charCodeAt(s - 1)))) {
      const e = numberAt(text, s);
      if (e >= 0) return { index: s, length: e - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// --------------------------------------------------------------------- operators, punctuation

/** `%(?=[({[])` */
const patternPunctuation: Matcher = (text, from) => {
  for (let p = text.indexOf("%", from); p >= 0; p = text.indexOf("%", p + 1)) {
    const c = at(text, p + 1);
    if (c === 0x28 || c === 0x7b || c === 0x5b) return { index: p, length: 1 };
  }
  return null;
};

const WORD_OPERATORS = ["absent", "and", "not", "or", "present", "xor"];

/** The operator alternatives at `s`: the length, or 0. */
function operatorLength(text: string, s: number): number {
  const c = text.charCodeAt(s);
  const n = at(text, s + 1);
  switch (c) {
    case 0x2d: // -
    case 0x2b: // +
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x7e: // ~
    case 0x21: // !
    case 0x5e: // ^
      return n === 0x3d ? 2 : 1;
    case 0x3d: // = [=>]?
      return n === 0x3d || n === 0x3e ? 2 : 1;
    case 0x26: // & [&=]?
      return n === 0x26 || n === 0x3d ? 2 : 1;
    case 0x7c: // | [|=]?
      return n === 0x7c || n === 0x3d ? 2 : 1;
    case 0x3c: {
      // <<?=?
      let k = s + 1;
      if (n === 0x3c) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
    case 0x3e: {
      // >>?>?=?
      let k = s + 1;
      if (at(text, k) === 0x3e) k++;
      if (at(text, k) === 0x3e) k++;
      if (at(text, k) === 0x3d) k++;
      return k - s;
    }
  }
  // (?:absent|and|not|or|present|xor)\b: no \b before them
  if (c === 0x61 || c === 0x6e || c === 0x6f || c === 0x70 || c === 0x78) {
    for (const w of WORD_OPERATORS) {
      if (text.startsWith(w, s) && isBoundary(text, s + w.length)) return w.length;
    }
  }
  return 0;
}

/** `[-+*\/%~!^]=?|=[=>]?|&[&=]?|\|[|=]?|<<?=?|>>?>?=?|(?:absent|and|not|or|present|xor)\b` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const length = operatorLength(text, s);
    if (length) return { index: s, length };
  }
  return null;
};

const PUNCTUATION = new Uint8Array(128);
for (const ch of ";[](){},.:") PUNCTUATION[ch.charCodeAt(0)] = 1;

/** `::|[;\[\]()\{\},.:]` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c < 128 && PUNCTUATION[c])
      return { index: s, length: c === 0x3a && at(text, s + 1) === 0x3a ? 2 : 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const interpolationInside: Grammar = {
  punctuation: { match: interpolationPunctuation },
  expression: { match: rest },
};

export const tremor: Grammar = {
  comment: { match: comment },
  "interpolated-string": {
    match: interpolatedString,
    greedy: true,
    inside: {
      interpolation: { match: interpolation, inside: interpolationInside },
      string: { match: rest },
    },
  },
  extractor: {
    match: extractor,
    greedy: true,
    inside: {
      regex: { match: extractorRegex },
      function: { match: extractorFunction },
      value: { match: extractorValue },
    },
  },
  identifier: { match: identifier, greedy: true },
  function: { match: fn },
  keyword: { match: keyword },
  boolean: { match: boolean },
  number: { match: number },
  "pattern-punctuation": { match: patternPunctuation, alias: "punctuation" },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

// the expression in an interpolation is tremor itself
interpolationInside.expression = { match: rest, inside: tremor };

export const definition: LanguageDefinition = { prism: "tremor", grammar: tremor };
