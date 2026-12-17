// Django/Jinja2 as Obsidian has it: prism-django.js (no other component changes it). Prism knows
// it as `django` and `jinja2` (one grammar object), and the component adds markup-templating's
// hooks for both names, each with its own placeholders (`___DJANGO0___`, `___JINJA20___`): under
// either name every `{{…}}`, `{%…%}` and `{#…#}` becomes a placeholder, the code is tokenized as
// markup, and each tag is put back as a `django` / `jinja2` token (alias `language-django` /
// `language-jinja2`) holding the tag tokenized with this grammar (see markup-templating.ts).
// Token types in Prism's order; only `string` is greedy.
import { at, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";

const QUOTE = 0x22;
const HASH = 0x23;
const PERCENT = 0x25;
const OPEN_PAREN = 0x28;
const PLUS = 0x2b;
const MINUS = 0x2d;
const BACKSLASH = 0x5c;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;

/** `\w*` at `i`: the end. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `\d*` at `i`: the end. */
function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `^\{#[\s\S]*?#\}$` (no `m`): the whole text, from its start, when it starts with `{#` and ends
 * with `#}` that don't overlap (the lazy body grows until `#\}$` holds: only at the end).
 */
const comment: Matcher = (text, from) => {
  const n = text.length;
  if (from !== 0 || n < 4) return null;
  if (text.charCodeAt(0) !== OPEN_BRACE || text.charCodeAt(1) !== HASH) return null;
  if (text.charCodeAt(n - 2) !== HASH || text.charCodeAt(n - 1) !== CLOSE_BRACE) return null;
  return { index: 0, length: n };
};

/**
 * `(^\{%[+-]?\s*)\w+` (lookbehind, no `m`): only from the start of the text. The optional sign
 * and the spaces are taken whole: giving one back leaves a sign or a space next, never `\w`.
 */
const tag: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== OPEN_BRACE || at(text, 1) !== PERCENT) return null;
  let s = 2;
  const c = at(text, s);
  if (c === PLUS || c === MINUS) s++;
  s = skipSpace(text, s);
  const e = wordEnd(text, s);
  return e > s ? { index: s, length: e - s } : null;
};

/**
 * `^\{[{%][+-]?|[+-]?[}%]\}$` (no `m`): `{{` or `{%` (and a sign) at the start of the text, else
 * the leftmost closing delimiter that ends the text: a sign one character before `}}` or `%}`.
 */
const delimiter: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && text.charCodeAt(0) === OPEN_BRACE) {
    const c = at(text, 1);
    if (c === OPEN_BRACE || c === PERCENT) {
      const s = at(text, 2);
      return { index: 0, length: s === PLUS || s === MINUS ? 3 : 2 };
    }
  }
  if (n < 2 || text.charCodeAt(n - 1) !== CLOSE_BRACE) return null;
  const c = text.charCodeAt(n - 2);
  if (c !== CLOSE_BRACE && c !== PERCENT) return null;
  const s = at(text, n - 3);
  if (n - 3 >= from && (s === PLUS || s === MINUS)) return { index: n - 3, length: 3 };
  return n - 2 >= from ? { index: n - 2, length: 2 } : null;
};

/**
 * Where `quote`'s string whose body starts at `k` in `root` ends: the closing quote + 1, or -1.
 * `(?:\\.|(?!\1)[^\\\r\n])*\1`: a backslash takes the next character unless it is a line
 * terminator (`.`) or there is none; a CR or LF fails it (U+2028 doesn't). Giving units back
 * leaves a backslash or a character that isn't the quote next, so the first quote the units
 * reach closes it. The body from a position ends the same wherever the string started: memoized.
 */
function stringBody(root: string, k: number, quote: number): number {
  return memoized(
    memo(root, quote === QUOTE ? "django-string-double" : "django-string-single"),
    k,
    (i) => {
      if (i >= root.length) return { done: -1 };
      const c = root.charCodeAt(i);
      if (c === quote) return { done: i + 1 };
      if (c === BACKSLASH) {
        if (i + 1 >= root.length || isLineTerminator(root.charCodeAt(i + 1))) return { done: -1 };
        return i + 2;
      }
      return c === 0x0a || c === 0x0d ? { done: -1 } : i + 1;
    },
  );
}

/**
 * `("|')(?:\\.|(?!\1)[^\\\r\n])*\1` (greedy): the first quote that opens a closed string. Quotes
 * are found by lookup (searched again after every match); the body is scanned on the text this
 * one is part of, and an end past it is no string here.
 */
const string: Matcher = (text, from) => {
  const n = text.length;
  let root: string | undefined;
  let offset = 0;
  let dq = nextOccurrence(text, '"', from);
  let sq = nextOccurrence(text, "'", from);
  while (dq >= 0 || sq >= 0) {
    const q = sq < 0 || (dq >= 0 && dq < sq) ? dq : sq;
    const c = text.charCodeAt(q);
    if (root === undefined) [root, offset] = located(text);
    const e = stringBody(root, q + 1 + offset, c);
    if (e >= 0 && e <= offset + n) return { index: q, length: e - offset - q };
    if (c === QUOTE) dq = nextOccurrence(text, '"', q + 1);
    else sq = nextOccurrence(text, "'", q + 1);
  }
  return null;
};

/** `(\|)\w+` (lookbehind): the first `|` (at `from` or later) with a word character after it. */
const filter: Matcher = (text, from) => {
  for (let p = text.indexOf("|", from); p >= 0; p = text.indexOf("|", p + 1)) {
    const e = wordEnd(text, p + 1);
    if (e > p + 1) return { index: p + 1, length: e - p - 1 };
  }
  return null;
};

/** Whether `text` has `not` at `i` with `\b` after it (`not\b`; the `n` is a word character). */
function notWord(text: string, i: number): boolean {
  return text.startsWith("not", i) && !isWord(at(text, i + 3));
}

/**
 * `(\bis\s+(?:not\s+)?)(?!not\b)\w+` (lookbehind) at an `is` at `p`: the end of the lookbehind
 * group, or -1. The spaces are taken whole (giving one back leaves a space next, which `\w`
 * can't take). With `not` and spaces after the first spaces, the word after those decides: if it
 * fails, skipping the optional group leaves `not` + a space next, which `(?!not\b)` refuses.
 */
function testStart(text: string, p: number): number {
  const s = skipSpace(text, p + 2);
  if (s === p + 2) return -1;
  if (notWord(text, s)) {
    const t = skipSpace(text, s + 3);
    if (t === s + 3) return -1; // `not` then no space: `(?!not\b)` fails at `s`
    return isWord(at(text, t)) && !notWord(text, t) ? t : -1;
  }
  return isWord(at(text, s)) ? s : -1;
}

/** `(\bis\s+(?:not\s+)?)(?!not\b)\w+`: an `is` at a word start, at `from` or later. */
const test: Matcher = (text, from) => {
  for (let p = text.indexOf("is", from); p >= 0; p = text.indexOf("is", p + 1)) {
    if (isWord(at(text, p - 1))) continue;
    const s = testStart(text, p);
    if (s >= 0) return { index: s, length: wordEnd(text, s) - s };
  }
  return null;
};

/** `[a-z_]` (i flag, no `u`: ASCII letters only) */
const isNameStart = (c: number) =>
  (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;

/**
 * `\b[a-z_]\w+(?=\s*\()` (i flag): a word of two or more characters that starts with a letter or
 * `_`, with `(` after it and its spaces. Giving word characters back leaves one next (not `(`
 * nor a space), so only the whole word can match; inside a word there is no `\b`.
 */
const fn: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (!isWord(c)) continue;
    const e = wordEnd(text, p + 1);
    if (isNameStart(c) && !isWord(at(text, p - 1)) && e - p >= 2) {
      if (at(text, skipSpace(text, e)) === OPEN_PAREN) return { index: p, length: e - p };
    }
    p = e - 1;
  }
  return null;
};

const keyword = words([
  "and",
  "as",
  "by",
  "else",
  "for",
  "if",
  "import",
  "in",
  "is",
  "loop",
  "not",
  "or",
  "recursive",
  "with",
  "without",
]);

/** `[-+%=]=?|!=|\*\*?=?|\/\/?=?|<[<=>]?|>[=>]?|[&|^~]` */
const operator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    const d = at(text, p + 1);
    switch (c) {
      case 0x2d: // -
      case 0x2b: // +
      case 0x25: // %
      case 0x3d: // =
        return { index: p, length: d === 0x3d ? 2 : 1 };
      case 0x21: // !
        if (d === 0x3d) return { index: p, length: 2 };
        break;
      case 0x2a: // *
      case 0x2f: {
        // `\*\*?=?`, `\/\/?=?`
        let e = p + 1;
        if (d === c) e++;
        if (at(text, e) === 0x3d) e++;
        return { index: p, length: e - p };
      }
      case 0x3c: // <
        return { index: p, length: d === 0x3c || d === 0x3d || d === 0x3e ? 2 : 1 };
      case 0x3e: // >
        return { index: p, length: d === 0x3d || d === 0x3e ? 2 : 1 };
      case 0x26: // &
      case 0x7c: // |
      case 0x5e: // ^
      case 0x7e: // ~
        return { index: p, length: 1 };
    }
  }
  return null;
};

/**
 * `\b\d+(?:\.\d+)?\b`: a digit at a word start, its digits, a fraction if a non-word character
 * follows it, else the digits if a non-word character follows them (a `.` does). Giving digits
 * back leaves a digit next (no `\b`); inside a word there is no `\b`.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (!isWord(c)) continue;
    if (isDigit(c) && !isWord(at(text, p - 1))) {
      const d = digitsEnd(text, p + 1);
      if (at(text, d) === 0x2e && isDigit(at(text, d + 1))) {
        const f = digitsEnd(text, d + 2);
        if (!isWord(at(text, f))) return { index: p, length: f - p };
      }
      if (!isWord(at(text, d))) return { index: p, length: d - p };
    }
    p = wordEnd(text, p + 1) - 1;
  }
  return null;
};

/** `[Ff]alse|[Nn]one|[Tt]rue`: anywhere, inside words too. */
const boolean: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    switch (text.charCodeAt(p) | 0x20) {
      case 0x66: // f
        if (text.startsWith("alse", p + 1)) return { index: p, length: 5 };
        break;
      case 0x6e: // n
        if (text.startsWith("one", p + 1)) return { index: p, length: 4 };
        break;
      case 0x74: // t
        if (text.startsWith("rue", p + 1)) return { index: p, length: 4 };
        break;
    }
  }
  return null;
};

/** `\b\w+\b`: the first whole word that starts at `from` or later. */
const variable: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    if (!isWord(text.charCodeAt(p))) continue;
    const e = wordEnd(text, p + 1);
    if (!isWord(at(text, p - 1))) return { index: p, length: e - p };
    p = e - 1;
  }
  return null;
};

export const django: Grammar = {
  comment: { match: comment },
  tag: { match: tag, alias: "keyword" },
  delimiter: { match: delimiter, alias: "punctuation" },
  string: { match: string, greedy: true },
  filter: { match: filter, alias: "function" },
  test: { match: test, alias: "function" },
  function: { match: fn },
  keyword: { match: keyword },
  operator: { match: operator },
  number: { match: number },
  boolean: { match: boolean },
  variable: { match: variable },
  punctuation: { match: oneOf("{}[](),.:;") },
};

/**
 * `\{\{[\s\S]*?\}\}|\{%[\s\S]*?%\}|\{#[\s\S]*?#\}` with the `g` flag: at the first `{` followed
 * by `{`, `%` or `#` whose close (`}}`, `%}`, `#}`) comes after it (not overlapping the opener),
 * the tag up to the first such close. The next close of each kind is kept between calls (the
 * starts only grow; -1 once there is none), so a run of openers without a close stays linear.
 */
export function djangoTags(): Matcher {
  const next = [-2, -2, -2];
  const closes = ["}}", "%}", "#}"];
  return (code, from) => {
    for (let p = code.indexOf("{", from); p >= 0; p = code.indexOf("{", p + 1)) {
      const c = at(code, p + 1);
      const kind = c === OPEN_BRACE ? 0 : c === PERCENT ? 1 : c === HASH ? 2 : -1;
      if (kind < 0) continue;
      let close = next[kind]!;
      if (close !== -1 && close < p + 2) next[kind] = close = code.indexOf(closes[kind]!, p + 2);
      if (close >= 0) return { index: p, length: close + 2 - p };
    }
    return null;
  };
}

export const definition: LanguageDefinition = {
  prism: "django",
  grammar: django,
  // the component adds the hooks for `django` and for `jinja2`, each checking its own name
  tokenize: (text, name) =>
    tokenizeTemplating(text, name, name === "jinja2" ? "jinja2" : "django", django, djangoTags),
};
