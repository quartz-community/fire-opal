// Java as Obsidian has it: prism-java.js (clike extended), then prism-javadoclike.js and
// prism-javadoc.js, which add `doc-comment` with javadoc inside (`rest`). Token types in
// Obsidian's order (`scripts/dump-grammar.ts java 3`). javadoc's `{@code …}` and `<code>`
// sections are tokenized with Java itself; its tags and entities are markup's patterns.
// Java's own matchers are exported (`javaMatchers`) for the languages built on it.
import {
  at,
  isDigit,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { afterStartOrAt, literal, oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { jsMatchers as js } from "./javascript";
import { tagKeyword } from "./jsdoc";
import { markup } from "./markup";
import { javadocParameter } from "./typescript";

const BACKSLASH = 0x5c;
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
const isUpper = (c: number) => c >= 0x41 && c <= 0x5a;
const isLetter = (c: number) => isLower(c) || isUpper(c);

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `i` is the start of a word (a `\b` before a `\w`). */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

// ------------------------------------------------------------------------------------- keywords

const KEYWORDS = [
  "abstract",
  "assert",
  "boolean",
  "break",
  "byte",
  "case",
  "catch",
  "char",
  "class",
  "const",
  "continue",
  "default",
  "do",
  "double",
  "else",
  "enum",
  "exports",
  "extends",
  "final",
  "finally",
  "float",
  "for",
  "goto",
  "if",
  "implements",
  "import",
  "instanceof",
  "int",
  "interface",
  "long",
  "module",
  "native",
  "new",
  "non-sealed",
  "null",
  "open",
  "opens",
  "package",
  "permits",
  "private",
  "protected",
  "provides",
  "public",
  "record",
  "requires",
  "return",
  "sealed",
  "short",
  "static",
  "strictfp",
  "super",
  "switch",
  "synchronized",
  "this",
  "throw",
  "throws",
  "to",
  "transient",
  "transitive",
  "try",
  "uses",
  "var",
  "void",
  "volatile",
  "while",
  "with",
  "yield",
];

const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/** `[(){}[\]<>=%~.:,;?+\-*\/&|^]`: what `record` mustn't be followed by to be a keyword. */
const AFTER_RECORD = new Set("(){}[]<>=%~.:,;?+-*/&|^".split("").map((c) => c.charCodeAt(0)));

/**
 * The keyword alternation (with `record(?!\s*[…])` and the closing `\b`) at `i`, without the
 * opening `\b`: the keyword's length, or 0. Every keyword ends with a letter and needs `\b`
 * after it, so at most one of them fits at `i`.
 */
function keywordAt(text: string, i: number): number {
  const c = at(text, i);
  const candidates = c >= 0 && c < 128 ? KEYWORDS_BY_FIRST[c] : undefined;
  if (!candidates) return 0;
  for (const w of candidates) {
    if (!text.startsWith(w, i) || isWord(at(text, i + w.length))) continue;
    if (w === "record") {
      const k = skipSpace(text, i + 6);
      if (k < text.length && AFTER_RECORD.has(text.charCodeAt(k))) continue;
    }
    return w.length;
  }
  return 0;
}

/** The keyword pattern: `\b(?:abstract|…|yield)\b`. */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (wordStart(text, i)) {
      const length = keywordAt(text, i);
      if (length) return { index: i, length };
    }
    // no `\b` inside a word (`non-sealed` starts at its word's start)
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

// -------------------------------------------------------------------------------------- strings

/**
 * `"""[ \t]*[\r\n](?:(?:"|"")?(?:\\.|[^"\\]))*"""` (greedy). The body takes runs of one or two
 * quotes each followed by a character or an escape, so it can't hold `"""`, and each position
 * has one way on: the body ends at the first run of three quotes (the match) or where it can't
 * go on (no match: no earlier position is followed by `"""`).
 */
const tripleString: Matcher = (text, from) => {
  for (let i = nextOccurrence(text, '"""', from); i >= 0; i = nextOccurrence(text, '"""', i + 1)) {
    let k = i + 3;
    while (is(text, k, " ") || is(text, k, "\t")) k++;
    if (!is(text, k, "\r") && !is(text, k, "\n")) continue;
    const end = tripleBodyEnd(text, k + 1);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

/** `\\.|[^"\\]` at `k`: its end, or -1. */
function unitEnd(text: string, k: number): number {
  if (k >= text.length) return -1;
  const c = text.charCodeAt(k);
  if (c === BACKSLASH) {
    return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1)) ? k + 2 : -1;
  }
  return c === 0x22 ? -1 : k + 1;
}

function tripleBodyEnd(text: string, start: number): number {
  return memoized(memo(text, "java-triple"), start, (k) => {
    if (is(text, k, '"')) {
      if (is(text, k + 1, '"')) {
        if (is(text, k + 2, '"')) return { done: k + 3 };
        const e = unitEnd(text, k + 2);
        return e < 0 ? { done: -1 } : e;
      }
      const e = unitEnd(text, k + 1);
      return e < 0 ? { done: -1 } : e;
    }
    const e = unitEnd(text, k);
    return e < 0 ? { done: -1 } : e;
  });
}

/**
 * `'(?:\\.|[^'\\\r\n]){1,6}'` (greedy): a quote is no unit, so the units stop at the first one;
 * U+2028 is a unit, but not after a backslash (`.`).
 */
const char: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    let k = q + 1;
    let units = 0;
    while (units < 6 && k < n) {
      const c = text.charCodeAt(k);
      if (c === 0x27 || c === 0x0a || c === 0x0d) break;
      if (c === BACKSLASH) {
        if (k + 1 >= n || isLineTerminator(text.charCodeAt(k + 1))) break;
        k += 2;
      } else k++;
      units++;
    }
    if (units > 0 && is(text, k, "'")) return { index: q, length: k + 1 - q };
  }
  return null;
};

/** `(^|[^\\])"(?:\\.|[^"\\\r\n])*"` (greedy). The body ends at the first `"` or nowhere. */
const string = afterStartOrAt(
  '"',
  (c) => c !== BACKSLASH,
  (text, q) =>
    memoized(memo(text, "java-string"), q + 1, (k) => {
      if (k >= text.length) return { done: -1 };
      const c = text.charCodeAt(k);
      if (c === BACKSLASH) {
        return k + 1 < text.length && !isLineTerminator(text.charCodeAt(k + 1))
          ? k + 2
          : { done: -1 };
      }
      if (c === 0x22) return { done: k + 1 };
      return c === 0x0a || c === 0x0d ? { done: -1 } : k + 1;
    }),
);

// ----------------------------------------------------------------------------------- annotation

/** `(^|[^.])@\w+(?:\s*\.\s*\w+)*` */
const annotation = afterStartOrAt(
  "@",
  (c) => c !== 0x2e,
  (text, q) => {
    if (!isWord(at(text, q + 1))) return -1;
    let e = wordEnd(text, q + 1);
    for (;;) {
      const k = skipSpace(text, e);
      if (!is(text, k, ".")) return e;
      const w = skipSpace(text, k + 1);
      if (!isWord(at(text, w))) return e;
      e = wordEnd(text, w);
    }
  },
);

// ------------------------------------------------------------------------------------- generics

/**
 * `<(?:[\w\s,.?]|&(?!&)|<…>)*>`, four levels of `<…>`, at `i`: its end, or -1. The alternatives
 * start with different characters and none of them is `>`, so there is one way to match.
 */
function genericsEnd(text: string, i: number, depth: number): number {
  let k = i + 1;
  for (;;) {
    if (k >= text.length) return -1;
    const c = text.charCodeAt(k);
    if (c === 0x3e) return k + 1;
    if (isWord(c) || isSpace(c) || c === 0x2c || c === 0x2e || c === 0x3f) k++;
    else if (c === 0x26) {
      if (is(text, k + 1, "&")) return -1;
      k++;
    } else if (c === 0x3c && depth > 1) {
      k = genericsEnd(text, k, depth - 1);
      if (k < 0) return -1;
    } else return -1;
  }
}

const generics: Matcher = (text, from) => {
  for (let i = text.indexOf("<", from); i >= 0; i = text.indexOf("<", i + 1)) {
    const end = genericsEnd(text, i, 4);
    if (end >= 0) return { index: i, length: end - i };
  }
  return null;
};

// ---------------------------------------------------------------------------------- class names

/**
 * `[a-z]\w*\s*\.\s*` or `[A-Z]\w*\s*\.\s*` (the caller checks the first letter) at the word
 * start `w`: its end, or -1. Each part is followed by something it can't take, so there is one
 * way to match.
 */
function segmentEnd(text: string, w: number): number {
  const k = skipSpace(text, wordEnd(text, w));
  return is(text, k, ".") ? skipSpace(text, k + 1) : -1;
}

/** Whether an `[A-Z]` segment starts at `k`. */
function upperSegmentAt(text: string, k: number): boolean {
  return isUpper(at(text, k)) && segmentEnd(text, k) >= 0;
}

/** The end of `(?:[a-z]\w*\s*\.\s*)*` at `w` (memoized: see `prefix`). */
function lowerSegmentsEnd(text: string, w: number): number {
  if (!isLower(at(text, w))) return w;
  return memoized(memo(text, "java-lower-segments"), w, (j) => {
    if (!isLower(at(text, j))) return { done: j };
    const e = segmentEnd(text, j);
    return e < 0 ? { done: j } : e;
  });
}

/**
 * The prefix `(?:[a-z]\w*\s*\.\s*)*(?:[A-Z]\w*\s*\.\s*)*` at `w`, taken greedily: where it ends
 * (`end`) and where its last `[A-Z]` segment starts (`lastUpper`, -1 if none; the regex gives
 * the `[A-Z]` segments back one by one when what follows fails). Both chains of segments end
 * where they end wherever in them they start (a chain of names separated by ` . ` has a start
 * after each space), so they are memoized: one chain per kind of segment.
 */
function prefix(text: string, w: number): { end: number; lastUpper: number } {
  const k = lowerSegmentsEnd(text, w);
  if (!upperSegmentAt(text, k)) return { end: k, lastUpper: -1 };
  const lastUpper = memoized(memo(text, "java-upper-segments"), k, (j) => {
    const e = segmentEnd(text, j);
    return upperSegmentAt(text, e) ? e : { done: j };
  });
  return { end: segmentEnd(text, lastUpper), lastUpper };
}

/**
 * class-name[0]'s name from the `[A-Z]` segment at `u` on: after the last segment, or (given
 * back) at the last segment whose name can end it. Each segment's result is its successor's, or
 * its own name: memoized by hand (`memoized` keeps one result per chain).
 */
function namingFromUpper(text: string, u: number): number {
  const known = memo(text, "java-naming")();
  const path: number[] = [];
  let k = u;
  let r: number;
  for (;;) {
    const m = known?.get(k);
    if (m !== undefined) {
      r = m;
      break;
    }
    path.push(k);
    const e = segmentEnd(text, k);
    if (upperSegmentAt(text, e)) {
      k = e;
      continue;
    }
    r = namingEnd(text, e);
    break;
  }
  for (let i = path.length - 1; i >= 0; i--) {
    if (r < 0) r = namingEnd(text, path[i]!);
    known?.set(path[i]!, r);
  }
  return r;
}

/** `[A-Z](?:[\d_A-Z]*[a-z]\w*)?\b` at `k`: a word with a lowercase letter, or one letter. */
function namingEnd(text: string, k: number): number {
  if (!isUpper(at(text, k))) return -1;
  const e = wordEnd(text, k + 1);
  if (e === k + 1) return e;
  for (let j = k + 1; j < e; j++) if (isLower(text.charCodeAt(j))) return e;
  return -1;
}

/**
 * Tries `core(w)` at each start the lookbehind `(^|[^\w.])` allows from `from` on: `w` at 0 (`^`,
 * only from 0), or after a character that is neither `\w` nor `.` (at `from` or later). The
 * prefix needs a letter there.
 */
function afterNonWordNonDot(text: string, from: number, core: (w: number) => number): Match | null {
  const n = text.length;
  for (let w = from === 0 ? 0 : from + 1; w < n; w++) {
    const c = text.charCodeAt(w);
    if (!isLetter(c)) continue;
    const p = w === 0 ? -1 : text.charCodeAt(w - 1);
    if (p < 0 || (!isWord(p) && p !== 0x2e)) {
      const end = core(w);
      if (end >= 0) return { index: w, length: end - w };
    }
    // no start inside a word
    while (w + 1 < n && isWord(text.charCodeAt(w + 1))) w++;
  }
  return null;
}

/** `(^|[^\w.])PREFIX[A-Z](?:[\d_A-Z]*[a-z]\w*)?\b` */
const className: Matcher = (text, from) =>
  afterNonWordNonDot(text, from, (w) => {
    const k = lowerSegmentsEnd(text, w);
    // the `[A-Z]` segments given back, last first: their names are followed by `\s*.`
    return upperSegmentAt(text, k) ? namingFromUpper(text, k) : namingEnd(text, k);
  });

/** `(?=\s+\w+\s*[;,=()]|\s*(?:\[[\s,]*\]\s*)?::\s*new\b)` at `k`. */
function declarationFollows(text: string, k: number): boolean {
  if (isSpace(at(text, k))) {
    const w = skipSpace(text, k);
    if (isWord(at(text, w))) {
      const t = skipSpace(text, wordEnd(text, w));
      const c = at(text, t);
      if (c === 0x3b || c === 0x2c || c === 0x3d || c === 0x28 || c === 0x29) return true;
    }
  }
  let t = skipSpace(text, k);
  if (is(text, t, "[")) {
    let j = t + 1;
    while (j < text.length && (isSpace(text.charCodeAt(j)) || text.charCodeAt(j) === 0x2c)) j++;
    if (is(text, j, "]")) t = skipSpace(text, j + 1);
  }
  if (!text.startsWith("::", t)) return false;
  const nw = skipSpace(text, t + 2);
  return text.startsWith("new", nw) && !isWord(at(text, nw + 3));
}

/**
 * `(^|[^\w.])PREFIX[A-Z]\w*(?=…)`: a name followed by a declared name or `::new`. A `[A-Z]`
 * segment given back is followed by `\s*.`, which the lookahead refuses, so only the name after
 * the prefix can match.
 */
const classNameDeclared: Matcher = (text, from) =>
  afterNonWordNonDot(text, from, (w) => {
    const { end } = prefix(text, w);
    if (!isUpper(at(text, end))) return -1;
    const e = wordEnd(text, end);
    return declarationFollows(text, e) ? e : -1;
  });

const CLASS_KEYWORDS = [
  "class",
  "enum",
  "extends",
  "implements",
  "instanceof",
  "interface",
  "new",
  "record",
  "throws",
];

/**
 * `(\b(?:class|…|throws)\s+)PREFIX[A-Z]\w*\b`: after the prefix, or (given back) at its last
 * `[A-Z]` segment, whose name is followed by `\s*.` (a `\b`).
 */
const classNameAfterKeyword: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (wordStart(text, s)) {
      for (const kw of CLASS_KEYWORDS) {
        if (!text.startsWith(kw, s)) continue;
        const k = s + kw.length;
        if (!isSpace(at(text, k))) break;
        const w = skipSpace(text, k);
        if (!isLetter(at(text, w))) break;
        const { end, lastUpper } = prefix(text, w);
        if (isUpper(at(text, end))) return { index: w, length: wordEnd(text, end) - w };
        if (lastUpper >= 0) return { index: w, length: wordEnd(text, lastUpper) - w };
        break;
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `^[a-z]\w*(?:\s*\.\s*[a-z]\w*)*(?:\s*\.)?` (no `m`: the text's start only) */
const namespaceStart: Matcher = (text, from) => {
  if (from !== 0 || !isLower(at(text, 0))) return null;
  let e = wordEnd(text, 1);
  for (;;) {
    const k = skipSpace(text, e);
    if (!is(text, k, ".")) break;
    const w = skipSpace(text, k + 1);
    if (!isLower(at(text, w))) {
      e = k + 1;
      break;
    }
    e = wordEnd(text, w);
  }
  return { index: 0, length: e };
};

// --------------------------------------------------------------------------- imports, namespace

/** The start of `\bimport\s+` + `static\s+` if `withStatic`, ending at `from` or later: the name's start. */
function afterImport(text: string, s: number, withStatic: boolean): number {
  let k = s + 6;
  if (!isSpace(at(text, k))) return -1;
  k = skipSpace(text, k);
  if (!withStatic) return k;
  if (!text.startsWith("static", k) || !isSpace(at(text, k + 6))) return -1;
  return skipSpace(text, k + 6);
}

/** `\s*;` at `k` */
function semicolonFollows(text: string, k: number): boolean {
  return is(text, skipSpace(text, k), ";");
}

/**
 * The import patterns: `(\bimport\s+[static\s+])PREFIX(?:LAST)(?=\s*;)`. A segment given back
 * leaves a name followed by `\s*.`, which the lookahead refuses: only the end of the prefix can
 * be followed by the last name.
 */
function importPattern(withStatic: boolean, last: (text: string, k: number) => number): Matcher {
  return (text, from) => {
    for (let s = text.indexOf("import", from); s >= 0; s = text.indexOf("import", s + 1)) {
      if (!wordStart(text, s)) continue;
      const w = afterImport(text, s, withStatic);
      if (w < 0) continue;
      const { end } = prefix(text, w);
      const e = last(text, end);
      if (e >= 0 && semicolonFollows(text, e)) return { index: w, length: e - w };
    }
    return null;
  };
}

/** `[A-Z]\w*|\*` */
const importClass = importPattern(false, (text, k) =>
  isUpper(at(text, k)) ? wordEnd(text, k) : is(text, k, "*") ? k + 1 : -1,
);

/** `\w+|\*` */
const importStatic = importPattern(true, (text, k) =>
  isWord(at(text, k)) ? wordEnd(text, k) : is(text, k, "*") ? k + 1 : -1,
);

/** `\w+` */
const wordRun: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (isWord(text.charCodeAt(i))) return { index: i, length: wordEnd(text, i) - i };
  }
  return null;
};

/** `\b\w+$` (no `m`): the word that ends the text, from its start. */
const lastWord: Matcher = (text, from) => {
  let r = text.length;
  while (r > 0 && isWord(text.charCodeAt(r - 1))) r--;
  return r < text.length && r >= from ? { index: r, length: text.length - r } : null;
};

const NAMESPACE_KEYWORDS = [
  "exports",
  "import",
  "module",
  "open",
  "opens",
  "package",
  "provides",
  "requires",
  "to",
  "transitive",
  "uses",
  "with",
];

/** `\s+(?!KEYWORD)[a-z]\w*(?:\.[a-z]\w*)*\.?` at `k`: its end, or -1. */
function namespaceNameEnd(text: string, k: number): number {
  if (!isSpace(at(text, k))) return -1;
  const q = skipSpace(text, k);
  if (!isLower(at(text, q)) || keywordAt(text, q)) return -1;
  let e = wordEnd(text, q);
  while (is(text, e, ".") && isLower(at(text, e + 1))) e = wordEnd(text, e + 1);
  return is(text, e, ".") ? e + 1 : e;
}

/**
 * `(\b(?:exports|import(?:\s+static)?|module|open|…|with)\s+)(?!KEYWORDS)[a-z]\w*(?:\.[a-z]\w*)*\.?`:
 * the alternatives in order (`import static` before `import`), each with its name.
 */
const namespace: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (wordStart(text, s)) {
      for (const kw of NAMESPACE_KEYWORDS) {
        if (!text.startsWith(kw, s)) continue;
        let k = s + kw.length;
        if (kw === "import" && isSpace(at(text, k))) {
          const t = skipSpace(text, k);
          if (text.startsWith("static", t)) {
            const e = namespaceNameEnd(text, t + 6);
            if (e >= 0) {
              const q = skipSpace(text, t + 6);
              return { index: q, length: e - q };
            }
          }
        }
        const e = namespaceNameEnd(text, k);
        if (e >= 0) {
          k = skipSpace(text, k);
          return { index: k, length: e - k };
        }
      }
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

// ------------------------------------------------------------------------------------ functions

/** `(::\s*)[a-z_]\w*` */
const methodReference: Matcher = (text, from) => {
  for (let q = text.indexOf("::", from); q >= 0; q = text.indexOf("::", q + 1)) {
    const k = skipSpace(text, q + 2);
    const c = at(text, k);
    if (isLower(c) || c === 0x5f) return { index: k, length: wordEnd(text, k) - k };
  }
  return null;
};

// -------------------------------------------------------------------------------------- numbers

/** `[\da-f_]` (`i`) */
const isHexOrUnderscore = (c: number) =>
  isDigit(c) || (c >= 0x61 && c <= 0x66) || (c >= 0x41 && c <= 0x46) || c === 0x5f;
/** `[\da-f_p+-]` (`i`) */
const isHexFraction = (c: number) =>
  isHexOrUnderscore(c) || c === 0x70 || c === 0x50 || c === 0x2b || c === 0x2d;
const isDigitOrUnderscore = (c: number) => isDigit(c) || c === 0x5f;

/** The end of the run of characters `ok` takes from `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `\.[\da-f_p+-]+\b` at `i` (`i` is the `.`), backing off to a `\b`: its end, or -1. */
function hexFractionEnd(text: string, i: number): number {
  if (!is(text, i, ".")) return -1;
  for (let e = runEnd(text, i + 1, isHexFraction); e >= i + 2; e--) {
    if (isWord(text.charCodeAt(e - 1)) !== isWord(at(text, e))) return e;
  }
  return -1;
}

/** `(?:e[+-]?\d[\d_]*)?[dfl]?` (`i`) at `k`: its end. */
function exponentSuffixEnd(text: string, k: number): number {
  const c = at(text, k);
  if (c === 0x65 || c === 0x45) {
    let j = k + 1;
    if (is(text, j, "+") || is(text, j, "-")) j++;
    if (isDigit(at(text, j))) k = runEnd(text, j + 1, isDigitOrUnderscore);
  }
  const d = at(text, k);
  return d === 0x64 || d === 0x44 || d === 0x66 || d === 0x46 || d === 0x6c || d === 0x4c
    ? k + 1
    : k;
}

/** The number alternatives at the digit `s` (a word start): the binary, hex, then decimal. */
function numberAt(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30) {
    const x = at(text, s + 1);
    // `0b[01][01_]*L?\b`: the whole word, or nothing
    if ((x === 0x62 || x === 0x42) && (is(text, s + 2, "0") || is(text, s + 2, "1"))) {
      let k = runEnd(text, s + 3, (c) => c === 0x30 || c === 0x31 || c === 0x5f);
      if (is(text, k, "L") || is(text, k, "l")) k++;
      if (!isWord(at(text, k))) return k;
    }
    // `0x(?:\.[\da-f_p+-]+|[\da-f_]+(?:\.[\da-f_p+-]+)?)\b`
    if (x === 0x78 || x === 0x58) {
      const q = s + 2;
      if (is(text, q, ".")) {
        const e = hexFractionEnd(text, q);
        if (e >= 0) return e;
      } else if (isHexOrUnderscore(at(text, q))) {
        const h = runEnd(text, q + 1, isHexOrUnderscore);
        const e = hexFractionEnd(text, h);
        if (e >= 0) return e;
        if (!isWord(at(text, h))) return h;
      }
    }
  }
  // `\d[\d_]*(?:\.[\d_]*)?` then the optional rest: nothing after it can fail
  let k = runEnd(text, s + 1, isDigitOrUnderscore);
  if (is(text, k, ".")) k = runEnd(text, k + 1, isDigitOrUnderscore);
  return exponentSuffixEnd(text, k);
}

/**
 * `\b0b…\b|\b0x…\b|(?:\b\d[\d_]*(?:\.[\d_]*)?|\B\.\d[\d_]*)(?:e[+-]?\d[\d_]*)?[dfl]?` (`i`): at a
 * digit that starts a word, or a `.` with no word character before it and a digit after it.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && wordStart(text, i)) {
        const end = numberAt(text, i);
        return { index: i, length: end - i };
      }
      // no `\b` inside a word (checked before skipping it: a long word of numbers, `3d3d…`,
      // is matched one number at a time from its start)
      while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
      continue;
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && wordStart(text, i)) {
      const end = exponentSuffixEnd(text, runEnd(text, i + 2, isDigitOrUnderscore));
      return { index: i, length: end - i };
    }
  }
  return null;
};

// ----------------------------------------------------------------------------------- operators

/** `<<=?|>>>?=?|->|--|\+\+|&&|\|\||::|[?:~]|[-+*\/%&|^!=<>]=?` at `i`: the length, or 0. */
function operatorLength(text: string, i: number): number {
  if (i >= text.length) return 0;
  const c = text.charCodeAt(i);
  const eq = is(text, i + 1, "=") ? 1 : 0;
  switch (c) {
    case 0x3c: // <
      if (is(text, i + 1, "<")) return is(text, i + 2, "=") ? 3 : 2;
      return 1 + eq;
    case 0x3e: // >
      if (is(text, i + 1, ">")) {
        let k = i + 2;
        if (is(text, k, ">")) k++;
        if (is(text, k, "=")) k++;
        return k - i;
      }
      return 1 + eq;
    case 0x2d: // -
      return is(text, i + 1, ">") || is(text, i + 1, "-") ? 2 : 1 + eq;
    case 0x2b: // +
    case 0x26: // &
    case 0x7c: // |
      return text.charCodeAt(i + 1) === c ? 2 : 1 + eq;
    case 0x3a: // :
      return is(text, i + 1, ":") ? 2 : 1;
    case 0x3f: // ?
    case 0x7e: // ~
      return 1;
    case 0x2a: // *
    case 0x2f: // /
    case 0x25: // %
    case 0x5e: // ^
    case 0x21: // !
    case 0x3d: // =
      return 1 + eq;
    default:
      return 0;
  }
}

/** `(^|[^.])(?:…)` (`m`): at a line start, or after a character that isn't `.`. */
const operator: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (isLineStart(text, p)) {
      const length = operatorLength(text, p);
      if (length) return { index: p, length };
    }
    if (text.charCodeAt(p) !== 0x2e) {
      const length = operatorLength(text, p + 1);
      if (length) return { index: p + 1, length };
    }
  }
  return null;
};

/** `\b[A-Z][A-Z_\d]+\b`: a whole word of capitals, digits and `_`, two characters or more. */
const constant: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    const start = i;
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
    if (!isUpper(c) || !wordStart(text, start) || i === start) continue;
    let ok = true;
    for (let j = start + 1; j <= i && ok; j++) {
      const d = text.charCodeAt(j);
      ok = isUpper(d) || isDigit(d) || d === 0x5f;
    }
    if (ok) return { index: start, length: i + 1 - start };
  }
  return null;
};

// -------------------------------------------------------------------------------------- javadoc

/** `#\s*\w+(?:\s*\([^()]*\))?` at `k` (the `#`): its end, or -1. */
function memberEnd(text: string, k: number): number {
  const w = skipSpace(text, k + 1);
  if (!isWord(at(text, w))) return -1;
  const e = wordEnd(text, w);
  const p = skipSpace(text, e);
  if (is(text, p, "(")) {
    for (let j = p + 1; j < text.length; j++) {
      const c = text.charCodeAt(j);
      if (c === 0x29) return j + 1;
      if (c === 0x28) break;
    }
  }
  return e;
}

/**
 * `(?:\b[a-zA-Z]\w+\s*\.\s*)*\b[A-Z]\w*(?:\s*MEMBER)?|MEMBER` at `k`: its end, or -1. Segments
 * are names of two characters or more; when no `[A-Z]` name follows them, the regex gives
 * segments back until one is (its name followed by `\s*.`, so no member).
 */
function referenceEnd(text: string, k: number): number {
  const upper: number[] = [];
  let j = k;
  for (;;) {
    const c = at(text, j);
    if (!isLetter(c)) break;
    const e = wordEnd(text, j);
    if (e - j < 2) break;
    const t = skipSpace(text, e);
    if (!is(text, t, ".")) break;
    if (isUpper(c)) upper.push(e);
    j = skipSpace(text, t + 1);
  }
  if (isUpper(at(text, j))) {
    const e = wordEnd(text, j);
    const t = skipSpace(text, e);
    if (is(text, t, "#")) {
      const m = memberEnd(text, t);
      if (m >= 0) return m;
    }
    return e;
  }
  if (upper.length) return upper.at(-1)!;
  return is(text, k, "#") ? memberEnd(text, k) : -1;
}

const REFERENCE_TAGS = ["exception", "link", "linkplain", "see", "throws", "value"];

/** `(@(?:exception|link|linkplain|see|throws|value)\s+(?:\*\s*)?)REFERENCE` */
const reference: Matcher = (text, from) => {
  for (let q = text.indexOf("@", from); q >= 0; q = text.indexOf("@", q + 1)) {
    for (const tag of REFERENCE_TAGS) {
      if (!text.startsWith(tag, q + 1)) continue;
      const k = q + 1 + tag.length;
      if (!isSpace(at(text, k))) continue;
      let r = skipSpace(text, k);
      // `(?:\*\s*)?` taken first; without it the reference would start at the `*`
      if (is(text, r, "*")) r = skipSpace(text, r + 1);
      const e = referenceEnd(text, r);
      if (e >= 0) return { index: r, length: e - r };
    }
  }
  return null;
};

/** `(#\s*)\w+` and, with `call`, `(?=\s*\()` after it. */
function member(call: boolean): Matcher {
  return (text, from) => {
    for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
      const w = skipSpace(text, q + 1);
      if (!isWord(at(text, w))) continue;
      const e = wordEnd(text, w);
      if (!call || is(text, skipSpace(text, e), "(")) return { index: w, length: e - w };
    }
    return null;
  };
}

/** `\b(?:[a-z]\w*\s*\.\s*)+` */
const referenceNamespace: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    if (isLower(c) && wordStart(text, s)) {
      let k = s;
      while (isLower(at(text, k))) {
        const e = segmentEnd(text, k);
        if (e < 0) break;
        k = e;
      }
      if (k > s) return { index: s, length: k - s };
    }
    while (s + 1 < n && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `\b[A-Z]\w*` */
const referenceClassName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s);
    if (isUpper(c) && wordStart(text, s)) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `(@param\s+)<[A-Z]\w*>` */
const typeParameter: Matcher = (text, from) => {
  for (let q = text.indexOf("@param", from); q >= 0; q = text.indexOf("@param", q + 1)) {
    if (!isSpace(at(text, q + 6))) continue;
    const k = skipSpace(text, q + 6);
    if (!is(text, k, "<") || !isUpper(at(text, k + 1))) continue;
    const e = wordEnd(text, k + 2);
    if (is(text, e, ">")) return { index: k, length: e + 1 - k };
  }
  return null;
};

/**
 * `\{(?:[^{}]|\{…\})*\}`, four levels of braces, at `k`: its end, or -1 (one way to match: the
 * alternatives take different characters).
 */
function bracesEnd(text: string, k: number, depth: number): number {
  let j = k + 1;
  for (;;) {
    if (j >= text.length) return -1;
    const c = text.charCodeAt(j);
    if (c === 0x7d) return j + 1;
    if (c === 0x7b) {
      if (depth === 1) return -1;
      j = bracesEnd(text, j, depth - 1);
      if (j < 0) return -1;
    } else j++;
  }
}

/**
 * `(?:[^\s{}]|\s+(?![\s}])|\{…\})+` from `k`, as far as it goes: each position has one way on
 * (a whole run of whitespace, not followed by `}`), so it doesn't depend on where it started.
 */
function codeBodyEnd(text: string, k: number): number {
  return memoized(memo(text, "javadoc-code"), k, (j) => {
    if (j >= text.length) return { done: j };
    const c = text.charCodeAt(j);
    if (c === 0x7d) return { done: j };
    if (c === 0x7b) {
      const e = bracesEnd(text, j, 4);
      return e < 0 ? { done: j } : e;
    }
    if (isSpace(c)) {
      const e = skipSpace(text, j);
      return is(text, e, "}") ? { done: j } : e;
    }
    return j + 1;
  });
}

/**
 * `(\{@code\s+(?!\s))BODY(?=\s*\})`: the body as far as it goes, then `\s*}` (no earlier end of
 * an iteration is followed by `\s*}`: each is followed by a character the body took).
 */
const codeSection: Matcher = (text, from) => {
  for (let q = text.indexOf("{@code", from); q >= 0; q = text.indexOf("{@code", q + 1)) {
    if (!isSpace(at(text, q + 6))) continue;
    const b = skipSpace(text, q + 6);
    const e = codeBodyEnd(text, b);
    if (e > b && is(text, skipSpace(text, e), "}")) return { index: b, length: e - b };
  }
  return null;
};

const CODE_TAGS = ["code", "pre", "tt"];

/**
 * `(<(code|pre|tt)>(?!<code>)\s*)\S(?:\S|\s+\S)*?(?=\s*<\/\2>)`: from the first character that
 * isn't whitespace to the first closing tag after it (whitespace before it left out).
 */
const htmlCodeSection: Matcher = (text, from) => {
  for (let q = text.indexOf("<", from); q >= 0; q = text.indexOf("<", q + 1)) {
    for (const tag of CODE_TAGS) {
      if (!text.startsWith(tag, q + 1) || !is(text, q + 1 + tag.length, ">")) continue;
      const k = q + tag.length + 2;
      if (text.startsWith("<code>", k)) break;
      const b = skipSpace(text, k);
      if (b >= text.length) break;
      const c = nextOccurrence(text, `</${tag}>`, b + 1);
      if (c < 0) break;
      let e = c;
      while (isSpace(text.charCodeAt(e - 1))) e--;
      return { index: b, length: e - b };
    }
  }
  return null;
};

/**
 * `(^(?:[\t ]*(?:\*\s*)*))[^*\s].*$` (`m`): at each line start, past tabs and spaces and then
 * `*`s and whitespace (across lines), a character that is neither, to the end of its line.
 */
const codeLine: Matcher = (text, from) => {
  const n = text.length;
  let s = from;
  if (!isLineStart(text, s)) {
    const t = nextLineEnd(text, s);
    if (t >= n) return null;
    s = t + 1;
  }
  for (;;) {
    let k = s;
    while (is(text, k, " ") || is(text, k, "\t")) k++;
    if (is(text, k, "*")) {
      k = memoized(memo(text, "javadoc-stars"), k, (j) =>
        is(text, j, "*") ? skipSpace(text, j + 1) : { done: j },
      );
    }
    if (k < n) {
      const c = text.charCodeAt(k);
      if (c !== 0x2a && !isSpace(c)) return { index: k, length: nextLineEnd(text, k) - k };
    }
    if (s >= n) return null;
    const t = nextLineEnd(text, s);
    if (t >= n) return null;
    s = t + 1;
  }
};

/** `.+` */
const lineRest: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    if (!isLineTerminator(text.charCodeAt(i)))
      return { index: i, length: nextLineEnd(text, i) - i };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

/** Java's own matchers (beyond clike's), for the languages built on it. */
export const javaMatchers = {
  tripleString,
  char,
  string,
  annotation,
  generics,
  importClass,
  importStatic,
  namespace,
  className,
  classNameDeclared,
  classNameAfterKeyword,
  /** `^[a-z]\w*(?:\s*\.\s*[a-z]\w*)*(?:\s*\.)?`: the package before a class name. */
  namespaceStart,
  keyword,
  methodReference,
  number,
  operator,
  constant,
};

const dot: Pattern = { match: literal(".") };
const namespacePattern: Pattern = { match: namespaceStart, inside: { punctuation: dot } };
const classNameInside: Grammar = { namespace: namespacePattern, punctuation: dot };
const classNamePattern: Pattern = { match: className, inside: classNameInside };
const star: Pattern = { match: literal("*") };
const word: Pattern = { match: wordRun };

export const java: Grammar = {};

/** javadoc (prism-javadoc.js over prism-javadoclike.js): inside Java's doc comments. */
export const javadoc: Grammar = {
  parameter: { match: javadocParameter },
  reference: {
    match: reference,
    inside: {
      function: { match: member(true) },
      field: { match: member(false) },
      namespace: { match: referenceNamespace, inside: { punctuation: dot } },
      "class-name": { match: referenceClassName },
      keyword: { match: keyword },
      punctuation: { match: oneOf("#()[],.") },
    },
  },
  "class-name": { match: typeParameter, inside: { punctuation: { match: oneOf(".<>") } } },
  "code-section": [
    {
      match: codeSection,
      inside: { code: { match: codeLine, alias: "language-java", inside: java } },
    },
    {
      match: htmlCodeSection,
      inside: {
        line: {
          match: codeLine,
          inside: {
            tag: markup.tag as Pattern,
            entity: markup.entity as Pattern[],
            code: { match: lineRest, alias: "language-java", inside: java },
          },
        },
      },
    },
  ],
  tag: markup.tag as Pattern,
  entity: markup.entity as Pattern[],
  keyword: { match: tagKeyword },
  punctuation: { match: oneOf("{}") },
};

Object.assign(java, {
  "doc-comment": { match: js.docComment, alias: "comment", inside: { rest: javadoc } },
  comment: [
    { match: clike.blockComment, greedy: true },
    { match: clike.lineComment, greedy: true },
  ],
  "triple-quoted-string": { match: tripleString, greedy: true, alias: "string" },
  char: { match: char, greedy: true },
  string: { match: string, greedy: true },
  annotation: { match: annotation, alias: "punctuation" },
  generics: {
    match: generics,
    inside: {
      "class-name": classNamePattern,
      keyword: { match: keyword },
      punctuation: { match: oneOf("<>(),.:") },
      operator: { match: oneOf("?&|") },
    },
  },
  import: [
    {
      match: importClass,
      inside: { namespace: namespacePattern, punctuation: dot, operator: star, "class-name": word },
    },
    {
      match: importStatic,
      alias: "static",
      inside: {
        namespace: namespacePattern,
        static: { match: lastWord },
        punctuation: dot,
        operator: star,
        "class-name": word,
      },
    },
  ],
  namespace: { match: namespace, inside: { punctuation: dot } },
  "class-name": [
    classNamePattern,
    { match: classNameDeclared, inside: classNameInside },
    { match: classNameAfterKeyword, inside: classNameInside },
  ],
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  function: [{ match: clike.function }, { match: methodReference }],
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: clike.punctuation },
  constant: { match: constant },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "java", grammar: java };
