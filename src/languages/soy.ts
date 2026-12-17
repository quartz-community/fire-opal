// Soy (Closure Templates) as Obsidian has it: prism-soy.js (no other component changes it). Under
// its id the markup-templating hooks apply: each Soy tag (`{{…}}`, `{…}` on one line, a `//` line
// comment after whitespace, a `/* … */` comment) becomes a placeholder, the code is tokenized as
// markup, and each tag is put back as a `soy` token of its own (see markup-templating.ts). Tags
// between `{literal}` and `{/literal}` are left as text (the hook's filter). Soy has no other
// names, so the grammar runs on the tags. Token types in Prism's order.
import { isDigit, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { memo, memoized, nextBlockClose, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const DOT = 0x2e;
const SLASH = 0x2f;
const EQUALS = 0x3d;
const QUESTION = 0x3f;
const AT = 0x40;
const OPEN_BRACKET = 0x5b;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const CR = 0x0d;
const LF = 0x0a;

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `[^\S\r\n]`: whitespace other than CR and LF (U+2028, U+2029, `\v`, `\f`, … are in). */
function isInlineSpace(c: number): boolean {
  return c !== CR && c !== LF && isSpace(c);
}

/** `/\*[\s\S]*?\*\//`: from the first `/*`, to the first `*\/` after it. */
const blockComment: Matcher = (text, from) => {
  const p = nextOccurrence(text, "/*", from);
  if (p < 0) return null;
  const close = nextBlockClose(text, p + 2);
  // a later `/*` has no `*/` after it either
  return close < 0 ? null : { index: p, length: close + 2 - p };
};

/** `(\s)\/\/.*` (greedy, lookbehind): a `//` after a whitespace character, to the line's end. */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "//", from + 1);
    q >= 0;
    q = nextOccurrence(text, "//", q + 1)
  ) {
    if (!isSpace(text.charCodeAt(q - 1))) continue;
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/**
 * `(\{+\/?<space>` + `rest`: the lookbehind starts at the first `{` of a run (at `from` or later).
 * `\{+` takes the whole run and `\/?` a `/` if there is one: giving either back leaves a `{` or a
 * `/` where `rest` needs a space or a letter. A run that fails from its first `{` fails from any
 * of them. `rest(i)` is the match from after the `/`, or null.
 */
function afterBraces(rest: (text: string, i: number) => Match | null): Matcher {
  return (text, from) => {
    for (let q = text.indexOf("{", from); q >= 0;) {
      let e = q + 1;
      while (e < text.length && text.charCodeAt(e) === OPEN_BRACE) e++;
      const m = rest(text, text.charCodeAt(e) === SLASH ? e + 1 : e);
      if (m) return m;
      q = text.indexOf("{", e);
    }
    return null;
  };
}

/** `\s+\.?[\w.]+` at `i` (after a command's name): the match of `\.?[\w.]+`, or null. */
function argument(text: string, i: number): Match | null {
  let k = i;
  while (k < text.length && isSpace(text.charCodeAt(k))) k++;
  if (k === i) return null;
  // `\.?[\w.]+` is the whole run of `[\w.]` (a lone `.` is given back to `[\w.]+`)
  let e = k;
  for (; e < text.length; e++) {
    const c = text.charCodeAt(e);
    if (c !== DOT && !isWord(c)) break;
  }
  return e > k ? { index: k, length: e - k } : null;
}

/** `\s*` from `i`: the end. */
function spaceEnd(text: string, i: number): number {
  while (i < text.length && isSpace(text.charCodeAt(i))) i++;
  return i;
}

const COMMANDS = ["alias", "call", "delcall", "delpackage", "deltemplate", "namespace", "template"];

/**
 * `(\{+\/?\s*(?:alias|call|delcall|delpackage|deltemplate|namespace|template)\s+)\.?[\w.]+`
 * (lookbehind): no command's name is a prefix of another that `\s` could follow.
 */
const commandArg = afterBraces((text, i) => {
  const k = spaceEnd(text, i);
  for (const name of COMMANDS) {
    if (text.startsWith(name, k)) return argument(text, k + name.length);
  }
  return null;
});

/** `(\{+\/?\s*@?param\??\s+)\.?[\w.]+` (lookbehind). */
const parameter = afterBraces((text, i) => {
  let k = spaceEnd(text, i);
  if (text.charCodeAt(k) === AT) k++;
  if (!text.startsWith("param", k)) return null;
  k += 5;
  // `\??` then `\s+`: giving back a `?` leaves it where `\s+` needs a space
  if (text.charCodeAt(k) === QUESTION) k++;
  return argument(text, k);
});

/**
 * keyword[0]'s alternatives in the order the regex tries them (`else(?:if)?` as `elseif` before
 * `else`, `@?param\??` as its four forms, longest first); no `\b` follows, so the first that is
 * there is the match.
 */
const KEYWORDS = [
  "\\n",
  "\\r",
  "\\t",
  "alias",
  "call",
  "case",
  "css",
  "default",
  "delcall",
  "delpackage",
  "deltemplate",
  "elseif",
  "else",
  "fallbackmsg",
  "foreach",
  "for",
  "ifempty",
  "if",
  "lb",
  "let",
  "literal",
  "msg",
  "namespace",
  "nil",
  "@param?",
  "@param",
  "param?",
  "param",
  "rb",
  "sp",
  "switch",
  "template",
  "xid",
];

/** `(\{+\/?[^\S\r\n]*)(?:\\[nrt]|alias|…|xid)` (lookbehind). */
const commandKeyword = afterBraces((text, i) => {
  let k = i;
  while (k < text.length && isInlineSpace(text.charCodeAt(k))) k++;
  for (const name of KEYWORDS) {
    if (text.startsWith(name, k)) return { index: k, length: name.length };
  }
  return null;
});

/**
 * `^\{+\/?|\/?\}+$` (no `m`): a run of `{` (and a `/`) at the fragment's start, else the run of
 * `}` that ends it (with the `/` before it), from the leftmost position at `from` or later.
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n > 0 && text.charCodeAt(0) === OPEN_BRACE) {
    let e = 1;
    while (e < n && text.charCodeAt(e) === OPEN_BRACE) e++;
    if (e < n && text.charCodeAt(e) === SLASH) e++;
    return { index: 0, length: e };
  }
  let r = n;
  while (r > 0 && text.charCodeAt(r - 1) === CLOSE_BRACE) r--;
  if (r === n) return null;
  let start = r > 0 && text.charCodeAt(r - 1) === SLASH ? r - 1 : r;
  if (start < from) start = from;
  return start < n ? { index: start, length: n - start } : null;
};

/** `\w+(?=X)`: the word run (from `from` on) that `X` follows, leftmost. */
function wordBefore(char: string): Matcher {
  return (text, from) => {
    for (let q = text.indexOf(char, from + 1); q >= 0; q = text.indexOf(char, q + 1)) {
      if (!isWord(text.charCodeAt(q - 1))) continue;
      let s = q - 1;
      while (s > from && isWord(text.charCodeAt(s - 1))) s--;
      return { index: s, length: q - s };
    }
    return null;
  };
}

/** `\w+(?==)` */
const property = wordBefore("=");

/**
 * `\$[^\W\d]\w*(?:\??(?:\.\w+|\[[^\]]+\]))*`: each step takes a `?` only where a step follows
 * (giving it back leaves a `?` where the step needs `.` or `[`), `.\w+` the whole run, `[…]` up to
 * the first `]` (across lines; at least one character between).
 */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let q = text.indexOf("$", from); q >= 0; q = text.indexOf("$", q + 1)) {
    const c = q + 1 < n ? text.charCodeAt(q + 1) : -1;
    if (c < 0 || !isWord(c) || isDigit(c)) continue;
    let k = wordEnd(text, q + 2);
    for (;;) {
      const j = k < n && text.charCodeAt(k) === QUESTION ? k + 1 : k;
      if (j >= n) break;
      const d = text.charCodeAt(j);
      if (d === DOT) {
        if (j + 1 >= n || !isWord(text.charCodeAt(j + 1))) break;
        k = wordEnd(text, j + 2);
      } else if (d === OPEN_BRACKET) {
        if (j + 1 >= n || text.charCodeAt(j + 1) === CLOSE_BRACKET) break;
        const close = nextOccurrence(text, "]", j + 2);
        if (close < 0) break;
        k = close + 1;
      } else break;
    }
    return { index: q, length: k - q };
  }
  return null;
};

/**
 * The body of a string from `i` (after its opening `quote`):
 * `(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1`, the end after the closing quote, or -1. Giving
 * an item back leaves a backslash or a character that isn't the quote where `\1` is tried, so
 * the first way through is the only one. The same from a position wherever the string started:
 * memoized, one memo per quote kind.
 */
function stringEnd(text: string, i: number, quote: number): number {
  const n = text.length;
  return memoized(memo(text, quote === QUOTE ? "soy-dq" : "soy-sq"), i, (k) => {
    if (k >= n) return { done: -1 };
    const c = text.charCodeAt(k);
    if (c === quote) return { done: k + 1 };
    if (c === BACKSLASH) {
      if (k + 1 >= n) return { done: -1 };
      return text.charCodeAt(k + 1) === CR && k + 2 < n && text.charCodeAt(k + 2) === LF
        ? k + 3
        : k + 2;
    }
    if (c === CR || c === LF) return { done: -1 };
    return k + 1;
  });
}

/** `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): the leftmost quote that closes. */
const string: Matcher = (text, from) => {
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const double = dq >= 0 && (sq < 0 || dq < sq);
    const p = double ? dq : sq;
    const end = stringEnd(text, p + 1, double ? QUOTE : APOSTROPHE);
    if (end >= 0) return { index: p, length: end - p };
    if (double) dq = nextOccurrence(text, '"', p + 1);
    else sq = nextOccurrence(text, "'", p + 1);
  }
  return null;
};

/** `\w+(?=\()` */
const functionCall = wordBefore("(");

/** `(\|[^\S\r\n]*)\w+` (lookbehind): the whole word run after a `|` and its spaces. */
const filter: Matcher = (text, from) => {
  for (let q = text.indexOf("|", from); q >= 0; q = text.indexOf("|", q + 1)) {
    let k = q + 1;
    while (k < text.length && isInlineSpace(text.charCodeAt(k))) k++;
    const e = wordEnd(text, k);
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

const boolean = words(["false", "true"]);

/** `[eE][+-]?\d+` at `i`: the end, or -1. */
function exponentEnd(text: string, i: number): number {
  const c = text.charCodeAt(i);
  if (c !== 0x65 && c !== 0x45) return -1;
  let k = i + 1;
  const s = text.charCodeAt(k);
  if (s === 0x2b || s === 0x2d) k++;
  let e = k;
  while (e < text.length && isDigit(text.charCodeAt(e))) e++;
  return e > k ? e : -1;
}

/** Whether `\b` holds after a word character at `i - 1`: no word character at `i`. */
function wordEndsAt(text: string, i: number): boolean {
  return i >= text.length || !isWord(text.charCodeAt(i));
}

/** `[\dA-F]` (no `i` flag) */
function isUpperHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46);
}

/**
 * `\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b0x[\dA-F]+\b` at a word start `p` (a digit): the end, or
 * -1. Every run is taken whole (giving a digit back leaves a digit before the `\b`); the optional
 * parts are tried taken before skipped: fraction and exponent, fraction, exponent, neither.
 */
function numberEnd(text: string, p: number): number {
  let d = p;
  while (d < text.length && isDigit(text.charCodeAt(d))) d++;
  let fraction = -1;
  if (text.charCodeAt(d) === DOT) {
    let f = d + 1;
    while (f < text.length && isDigit(text.charCodeAt(f))) f++;
    if (f > d + 1) fraction = f;
  }
  if (fraction >= 0) {
    const e = exponentEnd(text, fraction);
    if (e >= 0 && wordEndsAt(text, e)) return e;
    if (wordEndsAt(text, fraction)) return fraction;
  }
  const e = exponentEnd(text, d);
  if (e >= 0 && wordEndsAt(text, e)) return e;
  if (wordEndsAt(text, d)) return d;
  if (text.charCodeAt(p) === 0x30 && text.charCodeAt(p + 1) === 0x78) {
    let h = p + 2;
    while (h < text.length && isUpperHex(text.charCodeAt(h))) h++;
    if (h > p + 2 && wordEndsAt(text, h)) return h;
  }
  return -1;
}

/** number: at a word start that is a digit (`\b` before a digit). */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    if (!isWord(c)) continue;
    if (isDigit(c) && (i === 0 || !isWord(text.charCodeAt(i - 1)))) {
      const e = numberEnd(text, i);
      if (e >= 0) return { index: i, length: e - i };
    }
    // past the word: no word start inside it
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

/** `\b(?:and|not|or)\b` at a word start `i`: the length, or 0. */
function operatorWord(text: string, i: number): number {
  for (const w of ["and", "not", "or"]) {
    if (text.startsWith(w, i) && wordEndsAt(text, i + w.length)) return w.length;
  }
  return 0;
}

/** `\?:?|<=?|>=?|==?|!=|[+*\/%-]|\b(?:and|not|or)\b`: the leftmost sign or word. */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let i = from; i < n; i++) {
    const c = text.charCodeAt(i);
    const next = i + 1 < n ? text.charCodeAt(i + 1) : -1;
    switch (c) {
      case QUESTION:
        return { index: i, length: next === 0x3a ? 2 : 1 };
      case 0x3c: // <
      case 0x3e: // >
      case EQUALS:
        return { index: i, length: next === EQUALS ? 2 : 1 };
      case 0x21: // !
        if (next === EQUALS) return { index: i, length: 2 };
        continue;
      case 0x2b: // +
      case 0x2a: // *
      case SLASH:
      case 0x25: // %
      case 0x2d: // -
        return { index: i, length: 1 };
    }
    if (!isWord(c)) continue;
    if (i === 0 || !isWord(text.charCodeAt(i - 1))) {
      const length = operatorWord(text, i);
      if (length) return { index: i, length };
    }
    // past the word: no word start inside it
    while (i + 1 < n && isWord(text.charCodeAt(i + 1))) i++;
  }
  return null;
};

const punctuation = oneOf("{}()[]|.,:");

function stringPattern(): Pattern {
  return { match: string, greedy: true };
}

/** Prism's `Prism.languages.soy`. */
export const soy: Grammar = {
  comment: [{ match: blockComment }, { match: lineComment, greedy: true }],
  "command-arg": {
    match: commandArg,
    alias: "string",
    inside: { punctuation: { match: oneOf(".") } },
  },
  parameter: { match: parameter, alias: "variable" },
  keyword: [
    { match: commandKeyword },
    {
      match: words([
        "any",
        "as",
        "attributes",
        "bool",
        "css",
        "float",
        "html",
        "in",
        "int",
        "js",
        "list",
        "map",
        "null",
        "number",
        "string",
        "uri",
      ]),
    },
  ],
  delimiter: { match: delimiter, alias: "punctuation" },
  property: { match: property },
  variable: {
    match: variable,
    inside: {
      string: stringPattern(),
      number: { match: number },
      punctuation: { match: oneOf("[].?") },
    },
  },
  string: stringPattern(),
  function: [{ match: functionCall }, { match: filter }],
  boolean: { match: boolean },
  number: { match: number },
  operator: { match: operator },
  punctuation: { match: punctuation },
};

/** The next line terminator from `x` (`.`'s end), or the text's length. */
function lineTerminatorFrom(code: string, x: number): number {
  while (x < code.length && !isLineTerminator(code.charCodeAt(x))) x++;
  return x;
}

/** `code.indexOf(needle, x)` for ascending `x`, remembered while `x` stays before the result. */
function searcher(needle: string): (code: string, x: number) => number {
  let from = -1;
  let at = -2;
  return (code, x) => {
    if (x >= from && (at === -1 || x <= at)) return at;
    from = x;
    at = code.indexOf(needle, x);
    return at;
  };
}

/** The next line terminator from `x`, for ascending `x`, remembered like {@link searcher}. */
function lineEnds(): (code: string, x: number) => number {
  let from = -1;
  let at = -1;
  return (code, x) => {
    if (x >= from && x <= at) return at;
    from = x;
    at = lineTerminatorFrom(code, x);
    return at;
  };
}

/** A search whose leftmost match from `x` stands for every later `x` up to it. */
function remembered(find: (code: string, x: number) => Match | null) {
  let from = -1;
  let found: Match | null | undefined;
  return (code: string, x: number): Match | null => {
    if (found !== undefined && x >= from && (found === null || x <= found.index)) return found;
    from = x;
    found = find(code, x);
    return found;
  };
}

/**
 * prism-soy.js's `soyPattern` (`g`): `\{\{.+?\}\}|\{.+?\}|\s\/\/.*|\/\*[\s\S]*?\*\/`. Each
 * alternative starts with a different character (`{`, whitespace, `/`), so the leftmost of the
 * alternatives' own leftmost matches is the match; at a `{`, `{{…}}` (to the first `}}` at least
 * three characters on, before the line's end) is tried before `{…}` (to the first `}` at least
 * two on, before the line's end). Each search and each alternative's result is kept between
 * calls (the starts only grow).
 */
export function soyTags(): Matcher {
  const open = searcher("{");
  const close = searcher("}");
  const closes = searcher("}}");
  const braceLines = lineEnds();
  const braces = remembered((code, x) => {
    for (let p = open(code, x); p >= 0; p = open(code, p + 1)) {
      const end = braceLines(code, p + 1);
      if (code.charCodeAt(p + 1) === OPEN_BRACE) {
        const q = closes(code, p + 3);
        if (q >= 0 && q < end) return { index: p, length: q + 2 - p };
      }
      const q = close(code, p + 2);
      if (q >= 0 && q < end) return { index: p, length: q + 1 - p };
    }
    return null;
  });
  const slashes = searcher("//");
  const commentLines = lineEnds();
  const lineComments = remembered((code, x) => {
    for (let q = slashes(code, x + 1); q >= 0; q = slashes(code, q + 1)) {
      if (isSpace(code.charCodeAt(q - 1)))
        return { index: q - 1, length: commentLines(code, q + 2) + 1 - q };
    }
    return null;
  });
  const commentOpen = searcher("/*");
  const commentClose = searcher("*/");
  const blockComments = remembered((code, x) => {
    const p = commentOpen(code, x);
    if (p < 0) return null;
    const q = commentClose(code, p + 2);
    return q < 0 ? null : { index: p, length: q + 2 - p };
  });
  return (code, from) => {
    let best = braces(code, from);
    for (const m of [lineComments(code, from), blockComments(code, from)])
      if (m && (!best || m.index < best.index)) best = m;
    return best;
  };
}

/**
 * The hook's filter: a tag between `{literal}` and `{/literal}` is left as text (the two
 * themselves are tags). A new state for each text.
 */
function literalFilter(): (match: string) => boolean {
  let literal = false;
  return (match) => {
    if (match === "{/literal}") literal = false;
    if (literal) return false;
    if (match === "{literal}") literal = true;
    return true;
  };
}

export const definition: LanguageDefinition = {
  prism: "soy",
  grammar: soy,
  tokenize: (text, name) => tokenizeTemplating(text, name, "soy", soy, soyTags, literalFilter()),
};
