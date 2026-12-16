// Scala as Obsidian has it: prism-scala.js extends Java (`Prism.languages.extend('java', …)`,
// after javadoc has added `doc-comment` to Java), inserts `string-interpolation` before
// `triple-quoted-string`, and deletes `class-name`, `function` and `constant`. Token types in
// Obsidian's order (`scripts/dump-grammar.ts scala 3`). Java's patterns that Scala keeps are
// Java's matchers (and grammar objects, where Prism's copy is alike).
//
// `extend` clones Java deeply, so the javadoc inside Scala's doc comments is a copy whose code
// sections (`{@code …}`, `<code>…</code>`) are tokenized with Scala, not Java: the clone maps
// every reference to Java onto the clone, which `insertBefore` then replaces by the final Scala.
// The interpolation's `expression` is Scala too.
import { at, isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { words } from "../core/match";
import { memo, memoized, nextOccurrence } from "../core/textindex";
import { clikeMatchers as clike } from "./clike";
import type { LanguageDefinition } from "./definition";
import { jsMatchers as js } from "./javascript";
import { java, javadoc, javaMatchers } from "./java";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const DOLLAR = 0x24;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `i` is the start of a word (a `\b` before a `\w`). */
function wordStart(text: string, i: number): boolean {
  return i === 0 || !isWord(text.charCodeAt(i - 1));
}

// ------------------------------------------------------------------------------- interpolation

/**
 * `\{(?:[^{}]|\{[^{}]*\})*\}` at `b` (a `{`): its end, or -1. One way to match: a `{` inside
 * opens a group that has to close before the next brace, and the first `}` outside a group
 * closes the whole. Remembered per position on a long text (strings and their interpolations
 * reach the same `${` again in rematches).
 */
function bracedEnd(text: string, b: number): number {
  const known = memo(text, "scala-braces")();
  const k = known?.get(b);
  if (k !== undefined) return k;
  const n = text.length;
  let r = -1;
  for (let j = b + 1; j < n; j++) {
    const c = text.charCodeAt(j);
    if (c === CLOSE_BRACE) {
      r = j + 1;
      break;
    }
    if (c === OPEN_BRACE) {
      // `\{[^{}]*\}`: the next brace has to close it
      let m = j + 1;
      while (m < n) {
        const d = text.charCodeAt(m);
        if (d === OPEN_BRACE || d === CLOSE_BRACE) break;
        m++;
      }
      if (m >= n || text.charCodeAt(m) === OPEN_BRACE) break;
      j = m;
    }
  }
  known?.set(b, r);
  return r;
}

/**
 * `\$(?:[^{]|\{…\})` at `k` (a `$`): its end, or -1. A `$` takes any character but `{` after
 * it (a quote, a line break, another `$`), or a braced expression.
 */
function dollarUnitEnd(text: string, k: number): number {
  if (k + 1 >= text.length) return -1;
  return text.charCodeAt(k + 1) === OPEN_BRACE ? bracedEnd(text, k + 1) : k + 2;
}

/**
 * `(?:[^$]|\$(?:…))*?"""` from `k`: the lazy loop tries `"""` before each unit, and units have
 * no choices, so the body ends at the first `"""` its units reach (or fails at a `$` without a
 * unit). Memoized: where it ends doesn't depend on where it started.
 */
function tripleInterpolatedEnd(text: string, k: number): number {
  return memoized(memo(text, "scala-interpolated-triple"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === QUOTE && at(text, j + 1) === QUOTE && at(text, j + 2) === QUOTE)
      return { done: j + 3 };
    if (c !== DOLLAR) return j + 1;
    const e = dollarUnitEnd(text, j);
    return e < 0 ? { done: -1 } : e;
  });
}

/**
 * `(?:[^$"\r\n]|\$(?:…))*"` from `k`: no unit starts with `"`, so giving units back can't put a
 * `"` next: the first `"` the units reach closes it. A CR or LF fails it (U+2028 is a unit), as
 * does a `$` without a unit. Memoized.
 */
function interpolatedEnd(text: string, k: number): number {
  return memoized(memo(text, "scala-interpolated"), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === QUOTE) return { done: j + 1 };
    if (c === 0x0a || c === 0x0d) return { done: -1 };
    if (c !== DOLLAR) return j + 1;
    const e = dollarUnitEnd(text, j);
    return e < 0 ? { done: -1 } : e;
  });
}

/**
 * `\b[a-z]\w*(?:"""…"""|"…")` (`i`, greedy): a word that starts with an ASCII letter, right
 * before a `"` (`\w*` can't give back a `"`). The triple-quoted body first; without it,
 * `s"""x` is `s""`.
 */
const stringInterpolation: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, '"', from); q >= 0; q = nextOccurrence(text, '"', q + 1)) {
    let s = q;
    while (s > from && isWord(text.charCodeAt(s - 1))) s--;
    // no word before the quote, or one that starts before `from` (no `\b` inside it)
    if (s === q || !wordStart(text, s) || !isLetter(text.charCodeAt(s))) continue;
    if (at(text, q + 1) === QUOTE && at(text, q + 2) === QUOTE) {
      const e = tripleInterpolatedEnd(text, q + 3);
      if (e >= 0) return { index: s, length: e - s };
    }
    const e = interpolatedEnd(text, q + 1);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

/** `^\w+` (greedy, no `m`): the word the text starts with. */
const leadingWord: Matcher = (text, from) => {
  if (from !== 0 || !isWord(at(text, 0))) return null;
  return { index: 0, length: wordEnd(text, 0) };
};

/** `\\\$"|\$[$"]`: at each `$`, the `\$"` that starts before it, then `$$` or `$"`. */
const escape: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "$", from); p >= 0; p = nextOccurrence(text, "$", p + 1)) {
    const next = at(text, p + 1);
    if (p - 1 >= from && text.charCodeAt(p - 1) === BACKSLASH && next === QUOTE)
      return { index: p - 1, length: 3 };
    if (next === DOLLAR || next === QUOTE) return { index: p, length: 2 };
  }
  return null;
};

/** `\$(?:\w+|\{(?:[^{}]|\{[^{}]*\})*\})` */
const interpolation: Matcher = (text, from) => {
  for (let p = nextOccurrence(text, "$", from); p >= 0; p = nextOccurrence(text, "$", p + 1)) {
    const c = at(text, p + 1);
    if (isWord(c)) return { index: p, length: wordEnd(text, p + 1) - p };
    if (c === OPEN_BRACE) {
      const e = bracedEnd(text, p + 1);
      if (e >= 0) return { index: p, length: e - p };
    }
  }
  return null;
};

/** `^\$\{?|\}$` (no `m`): `$` or `${` at the start, else a `}` that ends the text. */
const interpolationPunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n > 0 && text.charCodeAt(0) === DOLLAR)
    return { index: 0, length: at(text, 1) === OPEN_BRACE ? 2 : 1 };
  if (n > 0 && n - 1 >= from && text.charCodeAt(n - 1) === CLOSE_BRACE)
    return { index: n - 1, length: 1 };
  return null;
};

/** `[\s\S]+`: the whole rest. */
const rest: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

// ------------------------------------------------------------------------------------- strings

/** `"""[\s\S]*?"""` (greedy): from a `"""` to the next one after it, or no match at all. */
const tripleString: Matcher = (text, from) => {
  const i = nextOccurrence(text, '"""', from);
  if (i < 0) return null;
  const c = nextOccurrence(text, '"""', i + 3);
  return c < 0 ? null : { index: i, length: c + 3 - i };
};

/**
 * `(?:\\.|(?!\1)[^\\\r\n])*\1` from `k` for the quote `quote`: the first unescaped `quote`, or
 * nothing (a CR or LF, a backslash before a line terminator or the end). One way on from each
 * position: memoized, one memo per kind of quote.
 */
function quotedEnd(text: string, k: number, quote: number, name: string): number {
  return memoized(memo(text, name), k, (j) => {
    if (j >= text.length) return { done: -1 };
    const c = text.charCodeAt(j);
    if (c === quote) return { done: j + 1 };
    if (c === BACKSLASH) {
      return j + 1 < text.length && !isLineTerminator(text.charCodeAt(j + 1))
        ? j + 2
        : { done: -1 };
    }
    return c === 0x0a || c === 0x0d ? { done: -1 } : j + 1;
  });
}

/** `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): the first quote of either kind that closes. */
const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (s < 0 || (d >= 0 && d < s)) {
      const e = quotedEnd(text, d + 1, QUOTE, "scala-string-double");
      if (e >= 0) return { index: d, length: e - d };
      d = nextOccurrence(text, '"', d + 1);
    } else {
      const e = quotedEnd(text, s + 1, APOSTROPHE, "scala-string-single");
      if (e >= 0) return { index: s, length: e - s };
      s = nextOccurrence(text, "'", s + 1);
    }
  }
  return null;
};

// ------------------------------------------------------------------------------------ keywords

const KEYWORDS = [
  "abstract",
  "case",
  "catch",
  "class",
  "def",
  "derives",
  "do",
  "else",
  "enum",
  "extends",
  "extension",
  "final",
  "finally",
  "for",
  "forSome",
  "given",
  "if",
  "implicit",
  "import",
  "infix",
  "inline",
  "lazy",
  "match",
  "new",
  "null",
  "object",
  "opaque",
  "open",
  "override",
  "package",
  "private",
  "protected",
  "return",
  "sealed",
  "self",
  "super",
  "this",
  "throw",
  "trait",
  "transparent",
  "try",
  "type",
  "using",
  "val",
  "var",
  "while",
  "with",
  "yield",
];

const KEYWORDS_BY_FIRST: Array<string[] | undefined> = [];
for (const w of KEYWORDS) (KEYWORDS_BY_FIRST[w.charCodeAt(0)] ??= []).push(w);

/**
 * `<-|=>|\b(?:abstract|…|yield)\b`: at each position the arrows, then a keyword that is a
 * whole word (every keyword is letters only, with `\b` on both sides).
 */
const keyword: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (c === 0x3c) {
      if (at(text, i + 1) === 0x2d) return { index: i, length: 2 };
      continue;
    }
    if (c === 0x3d) {
      if (at(text, i + 1) === 0x3e) return { index: i, length: 2 };
      continue;
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, i + 1);
    const candidates = c < 128 && wordStart(text, i) ? KEYWORDS_BY_FIRST[c] : undefined;
    if (candidates) {
      for (const w of candidates) {
        if (w.length === e - i && text.startsWith(w, i)) return { index: i, length: w.length };
      }
    }
    i = e - 1;
  }
  return null;
};

/** `\b(?:Any|AnyRef|…|Unit)\b` */
const builtin = words([
  "Any",
  "AnyRef",
  "AnyVal",
  "Boolean",
  "Byte",
  "Char",
  "Double",
  "Float",
  "Int",
  "Long",
  "Nothing",
  "Short",
  "String",
  "Unit",
]);

// ------------------------------------------------------------------------------------- numbers

/** `[\da-f]` (`i`) */
const isHex = (c: number) => isDigit(c) || ((c | 0x20) >= 0x61 && (c | 0x20) <= 0x66);

/** The end of the run of characters `ok` takes from `i`. */
function runEnd(text: string, i: number, ok: (c: number) => boolean): number {
  while (i < text.length && ok(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:e\d+)?[dfl]?` (`i`) at `k`: its end. */
function suffixEnd(text: string, k: number): number {
  if ((at(text, k) | 0x20) === 0x65 && isDigit(at(text, k + 1))) k = runEnd(text, k + 2, isDigit);
  const d = at(text, k) | 0x20;
  return d === 0x64 || d === 0x66 || d === 0x6c ? k + 1 : k;
}

/**
 * The number at the digit `s` (a word start): `0x(?:[\da-f]*\.)?[\da-f]+` (the group needs a hex
 * digit after its `.`; without the group, the hex digits after `0x`), else
 * `\d+(?:\.\d*)?(?:e\d+)?[dfl]?`, which always matches.
 */
function numberAt(text: string, s: number): number {
  if (text.charCodeAt(s) === 0x30 && (at(text, s + 1) | 0x20) === 0x78) {
    const h = runEnd(text, s + 2, isHex);
    if (at(text, h) === 0x2e && isHex(at(text, h + 1))) return runEnd(text, h + 2, isHex);
    if (h > s + 2) return h;
  }
  let k = runEnd(text, s + 1, isDigit);
  if (at(text, k) === 0x2e) k = runEnd(text, k + 1, isDigit);
  return suffixEnd(text, k);
}

/**
 * `\b0x…|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e\d+)?[dfl]?` (`i`): at a digit that starts a word, or a
 * `.` with no word character before it and a digit after it.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (isWord(c)) {
      if (isDigit(c) && wordStart(text, i)) return { index: i, length: numberAt(text, i) - i };
      // no `\b` inside a word
      i = wordEnd(text, i + 1) - 1;
      continue;
    }
    if (c === 0x2e && isDigit(at(text, i + 1)) && wordStart(text, i)) {
      const end = suffixEnd(text, runEnd(text, i + 2, isDigit));
      return { index: i, length: end - i };
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- symbol

/** `'[^\d\s\\]\w*` */
const symbol: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const c = at(text, q + 1);
    if (c < 0 || isDigit(c) || isSpace(c) || c === BACKSLASH) continue;
    return { index: q, length: wordEnd(text, q + 2) - q };
  }
  return null;
};

// ------------------------------------------------------------------------------------- grammar

/** Scala's own matchers, for the languages built on it. */
export const scalaMatchers = {
  stringInterpolation,
  tripleString,
  string,
  keyword,
  builtin,
  number,
  symbol,
};

export const scala: Grammar = {};

// javadoc's code sections as Scala's copy has them: the same patterns, with Scala inside
const [codeSection, htmlCodeSection] = javadoc["code-section"] as Pattern[];
const codeLine = codeSection!.inside!.code as Pattern;
const htmlLine = htmlCodeSection!.inside!.line as Pattern;
const htmlLineCode = htmlLine.inside!.code as Pattern;

/** javadoc as Scala's doc comments have it (see the top of this file). */
const scaladoc: Grammar = {
  ...javadoc,
  "code-section": [
    {
      match: codeSection!.match,
      inside: { code: { match: codeLine.match, alias: "language-java", inside: scala } },
    },
    {
      match: htmlCodeSection!.match,
      inside: {
        line: {
          match: htmlLine.match,
          inside: {
            tag: htmlLine.inside!.tag,
            entity: htmlLine.inside!.entity,
            code: { match: htmlLineCode.match, alias: "language-java", inside: scala },
          },
        },
      },
    },
  ],
};

Object.assign(scala, {
  "doc-comment": { match: js.docComment, alias: "comment", inside: { rest: scaladoc } },
  comment: java.comment,
  "string-interpolation": {
    match: stringInterpolation,
    greedy: true,
    inside: {
      id: { match: leadingWord, greedy: true, alias: "function" },
      escape: { match: escape, greedy: true, alias: "symbol" },
      interpolation: {
        match: interpolation,
        greedy: true,
        inside: {
          punctuation: { match: interpolationPunctuation },
          expression: { match: rest, inside: scala },
        },
      },
      string: { match: rest },
    },
  },
  "triple-quoted-string": { match: tripleString, greedy: true, alias: "string" },
  char: { match: javaMatchers.char, greedy: true },
  string: { match: string, greedy: true },
  annotation: java.annotation,
  generics: java.generics,
  import: java.import,
  namespace: java.namespace,
  keyword: { match: keyword },
  boolean: { match: clike.boolean },
  number: { match: number },
  operator: { match: javaMatchers.operator },
  punctuation: { match: clike.punctuation },
  builtin: { match: builtin },
  symbol: { match: symbol },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "scala", grammar: scala };
