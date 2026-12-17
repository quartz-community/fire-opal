// Lisp (Emacs Lisp, Common Lisp) as Obsidian has it: prism-lisp.js (no other component changes it,
// no hook). Token types in Obsidian's order. Greedy: `string`, `defun` and `lambda`.
//
// The grammar refers to itself, and prism-lisp.js builds it with a quirk this module copies
// object for object: `defun`'s `arguments` is a deep clone (`Prism.util.clone`) of the argument
// list grammar, made while `defun.inside.arguments` was still null. So the clone holds a copy of
// the whole language (`varform` and `rest` of its markers) whose `defun` has no `arguments` and
// whose `lambda` has the clone's argument list; only the clone has `sublist` (the original
// argument list).
import { at, isDigit, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const DQUOTE = 0x22;
const BACKSLASH = 0x5c;
const OPEN = 0x28;
const CLOSE = 0x29;
const AMP = 0x26;

/** `[-+*\/~!@$%^=<>{}\w]`: a symbol's characters (ASCII only). */
const SYM = new Uint8Array(128);
for (let c = 0; c < 128; c++) SYM[c] = isWord(c) ? 1 : 0;
for (const ch of "-+*/~!@$%^=<>{}") SYM[ch.charCodeAt(0)] = 1;
const isSym = (c: number) => c >= 0 && c < 128 && SYM[c] === 1;

/** The end of the `[-+*\/~!@$%^=<>{}\w]*` that starts at `i`. */
function symRunEnd(text: string, i: number): number {
  while (i < text.length && isSym(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `(?!\d)[-+*\/~!@$%^=<>{}\w]+` at `i`: the end, or -1. The run is taken whole: no symbol
 * character is whitespace, `)`, `(`, `'` or `&`, so nothing after a symbol in the grammar's
 * patterns accepts a character it gave back.
 */
function symAt(text: string, i: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  return isSym(c) && !isDigit(c) ? symRunEnd(text, i + 1) : -1;
}

/** The end of the `\s+` at `i`, or -1 when there is no whitespace there. */
function spaces(text: string, i: number): number {
  let k = i;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  return k > i ? k : -1;
}

function is(text: string, i: number, c: number): boolean {
  return i < text.length && text.charCodeAt(i) === c;
}

/** `X` + a symbol, for a character X: the first X followed by a symbol. */
function prefixed(x: string): Matcher {
  return (text, from) => {
    for (let q = text.indexOf(x, from); q >= 0; q = text.indexOf(x, q + 1)) {
      const e = symAt(text, q + 1);
      if (e >= 0) return { index: q, length: e - q };
    }
    return null;
  };
}

/** `(?!\d)[-+*\/~!@$%^=<>{}\w]+`: the first symbol character that isn't a digit, and its run. */
const symbol: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isSym(c) && !isDigit(c)) return { index: s, length: symRunEnd(text, s + 1) - s };
  }
  return null;
};

// ---- comments and strings

/** `;;;.*` */
const heading: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";;;", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 3) - q };
};

/** `;.*` */
const comment: Matcher = (text, from) => {
  const q = nextOccurrence(text, ";", from);
  return q < 0 ? null : { index: q, length: nextLineEnd(text, q + 1) - q };
};

/**
 * The scan of `(?:[^"\\]|\\.)*"` from `k`: the end after the closing `"`, or `-(f + 2)` where it
 * fails at `f` (a `\` before a line terminator or at the end, or the end of the text). Each unit
 * is forced, so where the scan ends doesn't depend on where it started: memoized.
 */
function stringScan(text: string, k: number): number {
  const n = text.length;
  return memoized(memo(text, "lisp-string"), k, (j) => {
    if (j >= n) return { done: -(n + 2) };
    const c = text.charCodeAt(j);
    if (c === DQUOTE) return { done: j + 1 };
    if (c !== BACKSLASH) return j + 1;
    const d = at(text, j + 1);
    // `.`: no line terminator
    if (d < 0 || d === 0x0a || d === 0x0d || d === 0x2028 || d === 0x2029)
      return { done: -(j + 2) };
    return j + 2;
  });
}

/**
 * `"(?:[^"\\]|\\.)*"` (greedy). A string that fails at `f` fails for every `"` before `f` too
 * (they are escaped, so their scans join this one's), so the search goes on after `f`.
 */
const string: Matcher = (text, from) => {
  let q = nextOccurrence(text, '"', from);
  while (q >= 0) {
    const r = stringScan(text, q + 1);
    if (r >= 0) return { index: q, length: r - q };
    const f = -r - 2;
    if (f >= text.length) return null;
    q = nextOccurrence(text, '"', f + 1);
  }
  return null;
};

const isUpperOrDash = (c: number) => (c >= 0x41 && c <= 0x5a) || c === 0x2d;

/**
 * `[-A-Z]+(?=[.,\s])`: a run followed by `.`, `,` or whitespace (giving characters back puts a
 * run character before the lookahead, so a run matches whole or not at all).
 */
const stringArgument: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isUpperOrDash(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isUpperOrDash(text.charCodeAt(e))) e++;
    const c = at(text, e);
    if (c === 0x2e || c === 0x2c || isSpace(c)) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `` `SYMBOL' `` */
const stringSymbol: Matcher = (text, from) => {
  for (let q = text.indexOf("`", from); q >= 0; q = text.indexOf("`", q + 1)) {
    const e = symAt(text, q + 1);
    if (e >= 0 && is(text, e, 0x27)) return { index: q, length: e + 1 - q };
  }
  return null;
};

// ---- symbols

/** `#?'SYMBOL`: the `#` belongs to it when it is there (and at `from` or later). */
const quotedSymbol: Matcher = (text, from) => {
  for (let q = text.indexOf("'", from); q >= 0; q = text.indexOf("'", q + 1)) {
    const e = symAt(text, q + 1);
    if (e < 0) continue;
    const s = q - 1 >= from && text.charCodeAt(q - 1) === 0x23 ? q - 1 : q;
    return { index: s, length: e - s };
  }
  return null;
};

/**
 * `,@?SYMBOL`: `@` is a symbol character too, so with or without it the match runs to the end
 * of the same run (`,@5` is the symbol `@5` after a `,`).
 */
const splice = prefixed(",");

// ---- forms after `(`

/**
 * `(\()(?:WORD|…)` followed by what `follows` accepts (lookbehind: the `(` at `from` or later).
 * No word is another followed by an accepted character, so the order doesn't matter.
 */
function parenWords(list: readonly string[], follows: (c: number) => boolean): Matcher {
  return (text, from) => {
    for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
      for (const w of list) {
        if (text.startsWith(w, p + 1) && follows(at(text, p + 1 + w.length)))
          return { index: p + 1, length: w.length };
      }
    }
    return null;
  };
}

const spaceOrClose = (c: number) => c === CLOSE || isSpace(c);

/** `(\()SYMBOL` */
const car: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    const e = symAt(text, p + 1);
    if (e >= 0) return { index: p + 1, length: e - p - 1 };
  }
  return null;
};

/** `[\s([]` */
const opensPrimitive = (c: number) => c === OPEN || c === 0x5b || isSpace(c);

/** `([\s([])(?:nil|t)(?=[\s)])` */
const boolean: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    if (!opensPrimitive(text.charCodeAt(s))) continue;
    const c = text.charCodeAt(s + 1);
    const n = c === 0x74 ? 1 : c === 0x6e && text.startsWith("nil", s + 1) ? 3 : 0;
    if (n && spaceOrClose(at(text, s + 1 + n))) return { index: s + 1, length: n };
  }
  return null;
};

/**
 * `([\s([])(?:[-+]?\d+(?:\.\d*)?)(?=[\s)])`: no choice changes the outcome (what a quantifier
 * gives back is a digit or `.`, which the lookahead refuses).
 */
const number: Matcher = (text, from) => {
  for (let s = from; s + 1 < text.length; s++) {
    if (!opensPrimitive(text.charCodeAt(s))) continue;
    let k = s + 1;
    const c = text.charCodeAt(k);
    if (c === 0x2b || c === 0x2d) k++;
    const digits = k;
    while (k < text.length && isDigit(text.charCodeAt(k))) k++;
    if (k === digits) continue;
    if (is(text, k, 0x2e)) {
      k++;
      while (k < text.length && isDigit(text.charCodeAt(k))) k++;
    }
    if (spaceOrClose(at(text, k))) return { index: s + 1, length: k - s - 1 };
  }
  return null;
};

const DEFVAR_KINDS = ["const", "custom", "group", "var"];

/** `(\()def(?:const|custom|group|var)\s+SYMBOL` */
const defvar: Matcher = (text, from) => {
  for (let p = text.indexOf("(def", from); p >= 0; p = text.indexOf("(def", p + 1)) {
    for (const kind of DEFVAR_KINDS) {
      if (!text.startsWith(kind, p + 4)) continue;
      const k = spaces(text, p + 4 + kind.length);
      const e = k < 0 ? -1 : symAt(text, k);
      if (e >= 0) return { index: p + 1, length: e - p - 1 };
    }
  }
  return null;
};

// ---- parenthesized groups

/** How deep prism-lisp.js's `nestedPar` (with the parentheses around it) nests: 6 levels. */
const MAX_DEPTH = 6;

/**
 * `\(` + `(?:[^()]|\((?:[^()]|\(…\([^()]*\)…\))*\))*` + `\)` at `p`: the `)` that closes the `(`
 * at `p`, or -1. Its alternatives start with different characters, so the regex has one way
 * through: it takes balanced groups up to six levels deep (this `(` counts) and fails on one
 * deeper or unclosed. Not memoized: a scan stops at the seventh unclosed `(`, so the scans from
 * all the `(`s of a text pass each character at most about six times, and a pattern tries each
 * `(` once per pass (a table of every group's `)` and depth, built once per text, measured no
 * faster on real code or on rematch cascades).
 */
function groupClose(text: string, p: number): number {
  let depth = 0;
  for (let k = p; k < text.length; k++) {
    const c = text.charCodeAt(k);
    if (c === OPEN) {
      if (++depth > MAX_DEPTH) return -1;
    } else if (c === CLOSE && --depth === 0) return k;
  }
  return -1;
}

/**
 * `(\()NESTED(?=\))` (lookbehind): the inside of a group (`arguments`, `sublist`). The group's
 * `(` at `from` or later.
 */
const arglist: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    const close = groupClose(text, p);
    if (close >= 0) return { index: p + 1, length: close - p - 1 };
  }
  return null;
};

/** The next `(def` or `(cl-def` at `from` or later (by lookup: `defun` is greedy). */
function nextDef(text: string, from: number): number {
  const a = nextOccurrence(text, "(def", from);
  const b = nextOccurrence(text, "(cl-def", from);
  return a < 0 ? b : b < 0 ? a : Math.min(a, b);
}

/**
 * `(\()(?:cl-)?(?:defmacro|defun\*?)\s+SYMBOL\s+\(NESTED\)` (greedy, lookbehind). Without a
 * `cl-`, `(?:cl-)?` given back leaves `cl-` where `def` is needed; a `*` given back leaves it
 * where `\s+` is needed: one way through.
 */
const defun: Matcher = (text, from) => {
  for (let p = nextDef(text, from); p >= 0; p = nextDef(text, p + 1)) {
    let k = p + 1;
    if (text.startsWith("cl-", k)) k += 3;
    if (text.startsWith("defmacro", k)) k += 8;
    else if (text.startsWith("defun", k)) {
      k += 5;
      if (is(text, k, 0x2a)) k++;
    } else continue;
    k = spaces(text, k);
    if (k < 0) continue;
    k = symAt(text, k);
    if (k < 0) continue;
    k = spaces(text, k);
    if (k < 0 || !is(text, k, OPEN)) continue;
    const close = groupClose(text, k);
    if (close >= 0) return { index: p + 1, length: close - p };
  }
  return null;
};

/** `&?SYMBOL` at `i`: the end, or -1 (`&` is no symbol character). */
function markedSymbol(text: string, i: number): number {
  return symAt(text, is(text, i, AMP) ? i + 1 : i);
}

/**
 * `(\()lambda\s+\(\s*(?:&?SYMBOL(?:\s+&?SYMBOL)*\s*)?\)` (greedy, lookbehind). Symbols are
 * taken whole and separated by whitespace, so the only way through is every symbol, then the
 * `)` after any whitespace.
 */
const lambda: Matcher = (text, from) => {
  for (
    let p = nextOccurrence(text, "(lambda", from);
    p >= 0;
    p = nextOccurrence(text, "(lambda", p + 1)
  ) {
    let k = spaces(text, p + 7);
    if (k < 0 || !is(text, k, OPEN)) continue;
    k++;
    while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    let e = markedSymbol(text, k);
    if (e >= 0) {
      for (;;) {
        const m = spaces(text, e);
        const next = m < 0 ? -1 : markedSymbol(text, m);
        if (next < 0) break;
        e = next;
      }
      k = e;
      while (k < text.length && isSpace(text.charCodeAt(k))) k++;
    }
    if (is(text, k, CLOSE)) return { index: p + 1, length: k - p };
  }
  return null;
};

/** `^lambda` */
const lambdaKeyword: Matcher = (text, from) =>
  from === 0 && text.startsWith("lambda") ? { index: 0, length: 6 } : null;

/** `^(?:cl-)?def\S+` */
const defunKeyword: Matcher = (text, from) => {
  if (from !== 0) return null;
  const k = text.startsWith("cl-def") ? 6 : text.startsWith("def") ? 3 : -1;
  if (k < 0) return null;
  let e = k;
  while (e < text.length && !isSpace(text.charCodeAt(e))) e++;
  return e > k ? { index: 0, length: e } : null;
};

/** `^def[a-z]+` */
const defvarKeyword: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("def")) return null;
  let e = 3;
  while (e < text.length && text.charCodeAt(e) >= 0x61 && text.charCodeAt(e) <= 0x7a) e++;
  return e > 3 ? { index: 0, length: e } : null;
};

/** `(^\s)SYMBOL` (lookbehind; `^` without `m`: only at the start of the text) */
const functionName: Matcher = (text, from) => {
  if (from !== 0 || !isSpace(at(text, 0))) return null;
  const e = symAt(text, 1);
  return e < 0 ? null : { index: 1, length: e - 1 };
};

/**
 * `&(?:WORD|…)\s+\S+(?:\s+\S+)*` (and `keys`' `(?:\s+&allow-other-keys)?`, which can never
 * follow): from the marker to the text's last non-whitespace character.
 */
function markerVars(list: readonly string[]): Matcher {
  return (text, from) => {
    let last = text.length;
    while (last > 0 && isSpace(text.charCodeAt(last - 1))) last--;
    for (let q = text.indexOf("&", from); q >= 0 && q < last; q = text.indexOf("&", q + 1)) {
      for (const w of list) {
        if (!text.startsWith(w, q + 1)) continue;
        const k = spaces(text, q + 1 + w.length);
        // after the whitespace, a non-whitespace character (`\s+` took all of it)
        if (k >= 0 && k < text.length) return { index: q, length: last - q };
      }
    }
    return null;
  };
}

/** `\(SYMBOL\s+(?=\S)NESTED\)` */
const varform: Matcher = (text, from) => {
  for (let p = text.indexOf("(", from); p >= 0; p = text.indexOf("(", p + 1)) {
    const e = symAt(text, p + 1);
    if (e < 0) continue;
    const k = spaces(text, e);
    if (k < 0 || k >= text.length) continue;
    const close = groupClose(text, p);
    if (close >= 0) return { index: p, length: close + 1 - p };
  }
  return null;
};

/** `(^|[\s(])SYMBOL` (lookbehind) */
const argument: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (s === 0) {
      const e = symAt(text, 0);
      if (e >= 0) return { index: 0, length: e };
    }
    const c = text.charCodeAt(s);
    if (c !== OPEN && !isSpace(c)) continue;
    const e = symAt(text, s + 1);
    if (e >= 0) return { index: s + 1, length: e - s - 1 };
  }
  return null;
};

/** `(\s)\.(?=\s)` (lookbehind) */
const cons: Matcher = (text, from) => {
  for (let q = text.indexOf(".", from + 1); q >= 0; q = text.indexOf(".", q + 1)) {
    if (isSpace(text.charCodeAt(q - 1)) && isSpace(at(text, q + 1))) return { index: q, length: 1 };
  }
  return null;
};

/** `(?:['`,]?\(|[)\[\]])` */
const punctuation: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === OPEN || c === CLOSE || c === 0x5b || c === 0x5d) return { index: s, length: 1 };
    if ((c === 0x27 || c === 0x60 || c === 0x2c) && is(text, s + 1, OPEN))
      return { index: s, length: 2 };
  }
  return null;
};

// ---- the grammar

const parens = oneOf("()");

const KEYWORDS = [
  "and",
  "cl-letf",
  "letf",
  "cl-loop",
  "cond",
  "cons",
  "error",
  "if",
  "lexical-let*",
  "lexical-let",
  "let*",
  "let",
  "message",
  "not",
  "null",
  "or",
  "provide",
  "require",
  "setq",
  "unless",
  "use-package",
  "when",
  "while",
];
const LOOP_KEYWORDS = ["append", "by", "collect", "concat", "do", "finally", "for", "in", "return"];

/** The language's token types; `defun` and `lambda` take their inside grammars. */
function language(defunInside: Grammar, lambdaInside: Grammar): Grammar {
  return {
    heading: { match: heading, alias: ["comment", "title"] },
    comment: { match: comment },
    string: { match: string, greedy: true, inside: STRING },
    "quoted-symbol": { match: quotedSymbol, alias: ["variable", "symbol"] },
    "lisp-property": { match: prefixed(":"), alias: "property" },
    splice: { match: splice, alias: ["symbol", "variable"] },
    keyword: [
      { match: parenWords(KEYWORDS, isSpace) },
      { match: parenWords(LOOP_KEYWORDS, isSpace) },
    ],
    declare: { match: parenWords(["declare"], spaceOrClose), alias: "keyword" },
    interactive: { match: parenWords(["interactive"], spaceOrClose), alias: "keyword" },
    boolean: { match: boolean },
    number: { match: number },
    defvar: { match: defvar, inside: DEFVAR },
    defun: { match: defun, greedy: true, inside: defunInside },
    lambda: { match: lambda, greedy: true, inside: lambdaInside },
    car: { match: car },
    punctuation: [{ match: punctuation }, { match: cons }],
  };
}

const STRING: Grammar = {
  argument: { match: stringArgument },
  symbol: { match: stringSymbol },
};

const DEFVAR: Grammar = {
  keyword: { match: defvarKeyword },
  variable: { match: symbol },
};

/** prism-lisp.js's `arg`: inside the marker forms of an argument list, over `lang`. */
function markerArgs(lang: Grammar): Grammar {
  return {
    "lisp-marker": { match: prefixed("&") },
    varform: { match: varform, inside: lang },
    argument: { match: argument, alias: "variable" },
    rest: lang,
  };
}

/** prism-lisp.js's `arglist.inside`, with `arg` over `lang`. */
function argumentList(lang: Grammar): Grammar {
  const args = markerArgs(lang);
  return {
    "rest-vars": { match: markerVars(["body", "rest"]), inside: args },
    "other-marker-vars": { match: markerVars(["aux", "optional"]), inside: args },
    keys: { match: markerVars(["key"]), inside: args },
    argument: { match: symbol, alias: "variable" },
    punctuation: { match: parens },
  };
}

function lambdaGrammar(args: Grammar): Grammar {
  return {
    keyword: { match: lambdaKeyword },
    arguments: { match: arglist, inside: args },
    punctuation: { match: parens },
  };
}

// The language and its argument list (`lambda`'s).
const defunGrammar: Grammar = {};
const lambdaArgs: Grammar = {};
export const lisp: Grammar = language(defunGrammar, lambdaGrammar(lambdaArgs));
Object.assign(lambdaArgs, argumentList(lisp));

// The clone `defun` has: a copy of the language without `defun` arguments, whose `lambda` has the
// clone's argument list, which also has `sublist` (the original list).
const clonedArgs: Grammar = {};
const clonedLanguage = language(
  {
    keyword: { match: defunKeyword },
    function: { match: functionName },
    punctuation: { match: parens },
  },
  lambdaGrammar(clonedArgs),
);
Object.assign(clonedArgs, argumentList(clonedLanguage), {
  sublist: { match: arglist, inside: lambdaArgs } satisfies Pattern,
});
Object.assign(defunGrammar, {
  keyword: { match: defunKeyword },
  arguments: { match: arglist, inside: clonedArgs },
  function: { match: functionName },
  punctuation: { match: parens },
});

export const definition: LanguageDefinition = { prism: "lisp", grammar: lisp };
