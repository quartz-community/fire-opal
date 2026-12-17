// Smarty as Obsidian has it: prism-smarty.js (no other component changes it). Under its id the
// markup-templating hooks apply: each Smarty tag (`{…}` with up to three levels of braces and
// quoted strings, `{* … *}`, `{php}…{/php}`) becomes a placeholder, the code is tokenized as
// markup, and each tag is put back as a `smarty` token of its own (see markup-templating.ts). Tags
// between `{literal}` and `{/literal}` are left as text (the hook's filter). Smarty has no other
// names, so the grammar runs on the tags (and, inside, on string interpolations and `{php}`
// delimiters). Token types in Prism's order.
import { at, isDigit, isLineTerminator, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { words } from "../core/match";
import { located, memo, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { tokenizeTemplating } from "./markup-templating";
import { php } from "./php";

/** Steps a scan takes before it records where it ends. */
const MEMO_AFTER = 64;

const QUOTE = 0x22;
const HASH = 0x23;
const APOSTROPHE = 0x27;
const OPEN_PAREN = 0x28;
const DOT = 0x2e;
const SLASH = 0x2f;
const EQUALS = 0x3d;
const GREATER = 0x3e;
const AT = 0x40;
const BACKSLASH = 0x5c;
const CLOSE_BRACKET = 0x5d;
const BACKTICK = 0x60;
const OPEN_BRACE = 0x7b;
const PIPE = 0x7c;
const CLOSE_BRACE = 0x7d;
const MINUS = 0x2d;

/** `[a-z_]` with the `i` flag (no `u`: ASCII letters only). */
function isNameStart(c: number): boolean {
  return (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a) || c === 0x5f;
}

/** The end of the `\w*` run that starts at `i`. */
function wordEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `^\{\*[\s\S]*?\*\}` (greedy, no `m`): only at the start of the text, up to the first `*}`. */
const comment: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("{*")) return null;
  const close = nextOccurrence(text, "*}", 2);
  return close < 0 ? null : { index: 0, length: close + 2 };
};

/** `^\{php\}[\s\S]*?\{\/php\}` (greedy): only at the start, up to the first `{/php}`. */
const embeddedPhp: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("{php}")) return null;
  const close = nextOccurrence(text, "{/php}", 5);
  return close < 0 ? null : { index: 0, length: close + 6 };
};

/** `^\{php\}|\{\/php\}$` (not greedy, no `m`): `{php}` at the start, else `{/php}` at the end. */
const phpDelimiter: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("{php}")) return { index: 0, length: 5 };
  const n = text.length;
  if (n - 6 >= from && text.endsWith("{/php}")) return { index: n - 6, length: 6 };
  return null;
};

/**
 * Where the body of a `quote` string that starts at `k` in `root` ends: the closing quote + 1, or
 * -1. `(?:\\.|[^"\\\r\n])*"`: a backslash takes the next character unless it is a line terminator
 * (`.`) or there is none (then nothing else takes the backslash); CR and LF end it (U+2028 is a
 * body character). Giving units back leaves a backslash or a non-quote next, so the first
 * unescaped quote closes it.
 *
 * The same from a position wherever the string started: a long scan is remembered at the
 * positions just after a quote it passed. Those are the only ones looked up again: a string starts
 * after a quote, and a quote inside a scan that didn't close it was escaped, so the scan passed
 * the position after it (`\"` repeated: every start fails at the line end). Recording every
 * position cost more than the scan on a 55k-character string.
 */
function stringBody(root: string, k: number, quote: number): number {
  const n = root.length;
  const handle = memo(root, quote === QUOTE ? "smarty-string-double" : "smarty-string-single");
  let m: Map<number, number> | undefined;
  let asked = false;
  let path: number[] | undefined;
  let steps = 0;
  let result: number;
  for (let i = k; ; steps++) {
    if (root.charCodeAt(i - 1) === quote) {
      if (!asked) {
        asked = true;
        m = handle();
      }
      if (m) {
        const known = m.get(i);
        if (known !== undefined) {
          result = known;
          break;
        }
        (path ??= []).push(i);
      }
    }
    if (i >= n) {
      result = -1;
      break;
    }
    const c = root.charCodeAt(i);
    if (c === quote) {
      result = i + 1;
      break;
    }
    if (c === BACKSLASH) {
      if (i + 1 >= n || isLineTerminator(root.charCodeAt(i + 1))) {
        result = -1;
        break;
      }
      i += 2;
    } else if (c === 0x0a || c === 0x0d) {
      result = -1;
      break;
    } else i++;
  }
  if (path && steps > MEMO_AFTER) for (const p of path) m!.set(p, result);
  return result;
}

/**
 * `"(?:\\.|[^"\\\r\n])*"` / `'(?:\\.|[^'\\\r\n])*'` (greedy): the first quote that opens a closed
 * string. Quotes are found by lookup (searched again after every match); the body is scanned on
 * the text this one is part of, an end past this text is no string here.
 */
function quoted(quote: number): Matcher {
  const ch = String.fromCharCode(quote);
  return (text, from) => {
    const n = text.length;
    let root: string | undefined;
    let offset = 0;
    for (let q = nextOccurrence(text, ch, from); q >= 0; q = nextOccurrence(text, ch, q + 1)) {
      if (root === undefined) [root, offset] = located(text);
      const e = stringBody(root, q + 1 + offset, quote);
      if (e >= 0 && e <= offset + n) return { index: q, length: e - offset - q };
    }
    return null;
  };
}

/**
 * `\{[^{}]*\}|`[^`]*``: at the first `{` whose next brace is a `}`, or the first backtick with
 * another after it. A `{` whose next brace is a `{` fails (that one is tried next); once no `}`
 * (or no second backtick) follows, no later start of that kind matches.
 */
const interpolation: Matcher = (text, from) => {
  const n = text.length;
  let braces = true;
  let backticks = true;
  for (let q = from; q < n; q++) {
    const c = text.charCodeAt(q);
    if (c === OPEN_BRACE && braces) {
      let k = q + 1;
      while (k < n) {
        const d = text.charCodeAt(k);
        if (d === OPEN_BRACE || d === CLOSE_BRACE) break;
        k++;
      }
      if (k === n) braces = false;
      else if (text.charCodeAt(k) === CLOSE_BRACE) return { index: q, length: k + 1 - q };
    } else if (c === BACKTICK && backticks) {
      const close = text.indexOf("`", q + 1);
      if (close >= 0) return { index: q, length: close + 1 - q };
      backticks = false;
    }
  }
  return null;
};

/** `^[{`]|[`}]$` (not greedy, no `m`). */
const interpolationPunctuation: Matcher = (text, from) => {
  const c = at(text, 0);
  if (from === 0 && (c === OPEN_BRACE || c === BACKTICK)) return { index: 0, length: 1 };
  const n = text.length;
  const d = at(text, n - 1);
  if (n - 1 >= from && (d === BACKTICK || d === CLOSE_BRACE)) return { index: n - 1, length: 1 };
  return null;
};

/** `[\s\S]+` */
const all: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** `\$\w+` */
const stringVariable: Matcher = (text, from) => {
  for (let q = text.indexOf("$", from); q >= 0; q = text.indexOf("$", q + 1)) {
    if (isWord(at(text, q + 1))) return { index: q, length: wordEnd(text, q + 1) - q };
  }
  return null;
};

/**
 * `(^\{\/?)[a-z_]\w*\b(?!\()` (i, lookbehind, greedy, no `m`): only from the start of the text.
 * `\w*` takes the whole name (a shorter one has a word character next: no `\b`), which a `(`
 * mustn't follow. Without the `/`, `[a-z_]` would be at the `/`: no other choice.
 */
const keyword: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== OPEN_BRACE) return null;
  const k = at(text, 1) === SLASH ? 2 : 1;
  if (!isNameStart(at(text, k))) return null;
  const e = wordEnd(text, k + 1);
  return at(text, e) === OPEN_PAREN ? null : { index: k, length: e - k };
};

/** `^\{\/?|\}$` (greedy, no `m`): `{` or `{/` at the start of the text, else `}` at its end. */
const delimiter: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === OPEN_BRACE) {
    return { index: 0, length: at(text, 1) === SLASH ? 2 : 1 };
  }
  const n = text.length;
  if (n - 1 >= from && at(text, n - 1) === CLOSE_BRACE) return { index: n - 1, length: 1 };
  return null;
};

/** `[\dA-Fa-f]` */
function isHex(c: number): boolean {
  return isDigit(c) || (c >= 0x41 && c <= 0x46) || (c >= 0x61 && c <= 0x66);
}

function digitsEnd(text: string, i: number): number {
  while (i < text.length && isDigit(text.charCodeAt(i))) i++;
  return i;
}

/** `(?:[Ee][-+]?\d+)?` at `i`: the end. */
function exponentEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c !== 0x45 && c !== 0x65) return i;
  let k = i + 1;
  const s = at(text, k);
  if (s === 0x2b || s === 0x2d) k++;
  return isDigit(at(text, k)) ? digitsEnd(text, k) : i;
}

/**
 * `\b0x[\dA-Fa-f]+|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:[Ee][-+]?\d+)?`: a digit at a word start always
 * matches (`0x` with a hex digit: the hex digits, nothing after them; else the decimal), as does
 * a `.` with no word character before it and a digit after. Inside a word nothing does.
 */
const number: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (isWord(c)) {
      if (isDigit(c) && !isWord(at(text, p - 1))) {
        if (c === 0x30 && at(text, p + 1) === 0x78 && isHex(at(text, p + 2))) {
          let e = p + 3;
          while (e < n && isHex(text.charCodeAt(e))) e++;
          return { index: p, length: e - p };
        }
        let e = digitsEnd(text, p);
        if (at(text, e) === DOT) e = digitsEnd(text, e + 1);
        return { index: p, length: exponentEnd(text, e) - p };
      }
      // the rest of the word: no boundary inside it
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
    } else if (c === DOT && !isWord(at(text, p - 1)) && isDigit(at(text, p + 1))) {
      return { index: p, length: exponentEnd(text, digitsEnd(text, p + 1)) - p };
    }
  }
  return null;
};

/** `\$(?!\d)\w+` */
const dollarVariable: Matcher = (text, from) => {
  for (let q = text.indexOf("$", from); q >= 0; q = text.indexOf("$", q + 1)) {
    const c = at(text, q + 1);
    if (isWord(c) && !isDigit(c)) return { index: q, length: wordEnd(text, q + 2) - q };
  }
  return null;
};

/** `#(?!\d)\w+#`: `\w+` gives back only word characters, never a `#`, so the whole run. */
const hashVariable: Matcher = (text, from) => {
  for (let q = text.indexOf("#", from); q >= 0; q = text.indexOf("#", q + 1)) {
    const c = at(text, q + 1);
    if (!isWord(c) || isDigit(c)) continue;
    const e = wordEnd(text, q + 2);
    if (at(text, e) === HASH) return { index: q, length: e + 1 - q };
  }
  return null;
};

/** `(?!\d)\w+\b(?!\()` at `t`: the end of the name, or -1 (a shorter name has no `\b`). */
function nameNotCalled(text: string, t: number): number {
  const c = at(text, t);
  if (!isWord(c) || isDigit(c)) return -1;
  const e = wordEnd(text, t + 1);
  return at(text, e) === OPEN_PAREN ? -1 : e;
}

/**
 * `(\.|->|\w\s*=)(?!\d)\w+\b(?!\()` (lookbehind): the leftmost lookbehind start. At a `.` or `->`
 * the name right after; at a word character, `=` after its spaces (the greedy `\s*` gives back
 * only spaces, never an `=`), then the name.
 */
const memberVariable: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    let t: number;
    if (c === DOT) t = s + 1;
    else if (c === MINUS && at(text, s + 1) === GREATER) t = s + 2;
    else if (isWord(c)) {
      const k = skipSpace(text, s + 1);
      if (at(text, k) !== EQUALS) continue;
      t = k + 1;
    } else continue;
    const e = nameNotCalled(text, t);
    if (e >= 0) return { index: t, length: e - t };
  }
  return null;
};

/** `(\[)(?!\d)\w+(?=\])` (lookbehind): `[`, a name (the whole run), `]`. */
const indexVariable: Matcher = (text, from) => {
  for (let q = text.indexOf("[", from); q >= 0; q = text.indexOf("[", q + 1)) {
    const c = at(text, q + 1);
    if (!isWord(c) || isDigit(c)) continue;
    const e = wordEnd(text, q + 2);
    if (at(text, e) === CLOSE_BRACKET) return { index: q + 1, length: e - q - 1 };
  }
  return null;
};

/**
 * `(\|\s*)@?[a-z_]\w*|\b[a-z_]\w*(?=\()` (i, lookbehind): at a `|`, after its spaces an optional
 * `@` and a name (the greedy `\s*` and `@?` give back nothing that a name can start with); at a
 * word start, a name a `(` follows (a shorter one has a word character next).
 */
const func: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (c === PIPE) {
      let t = skipSpace(text, s + 1);
      const d = at(text, t);
      if (d === AT && isNameStart(at(text, t + 1))) t++;
      else if (!isNameStart(d)) continue;
      const start = d === AT ? t - 1 : t;
      return { index: start, length: wordEnd(text, t + 1) - start };
    }
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isNameStart(c) && !isWord(at(text, s - 1)) && at(text, e) === OPEN_PAREN)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `\b[a-z_]\w*(?=\s*=)` (i): a name at a word start, `=` after its spaces. */
const attrName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    const e = wordEnd(text, s + 1);
    if (isNameStart(c) && !isWord(at(text, s - 1)) && at(text, skipSpace(text, e)) === EQUALS)
      return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

/** `[\[\](){}.,:`]|->` */
const PUNCTUATION = new Uint8Array(128);
for (const ch of "[](){}.,:`") PUNCTUATION[ch.charCodeAt(0)] = 1;
const punctuation: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    const c = text.charCodeAt(p);
    if (c < 128 && PUNCTUATION[c]) return { index: p, length: 1 };
    if (c === MINUS && at(text, p + 1) === GREATER) return { index: p, length: 2 };
  }
  return null;
};

/** `[+\-*\/%]|==?=?|[!<>]=?|&&|\|\|?` */
const symbolOperator: Matcher = (text, from) => {
  const n = text.length;
  for (let p = from; p < n; p++) {
    switch (text.charCodeAt(p)) {
      case 0x2b: // +
      case MINUS:
      case 0x2a: // *
      case SLASH:
      case 0x25: // %
        return { index: p, length: 1 };
      case EQUALS: {
        let e = p + 1;
        if (at(text, e) === EQUALS) e++;
        if (at(text, e) === EQUALS) e++;
        return { index: p, length: e - p };
      }
      case 0x21: // !
      case 0x3c: // <
      case GREATER:
        return { index: p, length: at(text, p + 1) === EQUALS ? 2 : 1 };
      case 0x26: // &
        if (at(text, p + 1) === 0x26) return { index: p, length: 2 };
        break;
      case PIPE:
        return { index: p, length: at(text, p + 1) === PIPE ? 2 : 1 };
    }
  }
  return null;
};

/** `(?:div|even|odd)(?:\s+by)?\b` at `u`: the end, or -1. */
function isTestEnd(text: string, u: number): number {
  let v = -1;
  for (const w of ["div", "even", "odd"]) {
    if (text.startsWith(w, u)) {
      v = u + w.length;
      break;
    }
  }
  if (v < 0) return -1;
  // `\s+by` then `\b`; giving spaces back leaves a space where `by` should be
  const x = skipSpace(text, v);
  if (x > v && text.startsWith("by", x) && !isWord(at(text, x + 2))) return x + 2;
  return isWord(at(text, v)) ? -1 : v;
}

/**
 * `\bis\s+(?:not\s+)?(?:div|even|odd)(?:\s+by)?\b`: `is` at a word start, its spaces (all of
 * them: a space given back is where a word should be), `not` and its spaces if the test follows
 * them, else the test right away.
 */
const isOperator: Matcher = (text, from) => {
  for (let q = text.indexOf("is", from); q >= 0; q = text.indexOf("is", q + 1)) {
    if (isWord(at(text, q - 1))) continue;
    const t = skipSpace(text, q + 2);
    if (t === q + 2) continue;
    if (text.startsWith("not", t)) {
      const u = skipSpace(text, t + 3);
      if (u > t + 3) {
        const e = isTestEnd(text, u);
        if (e >= 0) return { index: q, length: e - q };
      }
    }
    const e = isTestEnd(text, t);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

export const smarty: Grammar = {};

const expression: Grammar = {
  "interpolation-punctuation": { match: interpolationPunctuation, alias: "punctuation" },
  expression: { match: all, inside: smarty },
};

Object.assign(smarty, {
  comment: { match: comment, greedy: true },
  "embedded-php": {
    match: embeddedPhp,
    greedy: true,
    inside: {
      smarty: { match: phpDelimiter, inside: smarty },
      php: { match: all, alias: "language-php", inside: php },
    },
  },
  string: [
    {
      match: quoted(QUOTE),
      greedy: true,
      inside: {
        interpolation: { match: interpolation, inside: expression },
        variable: { match: stringVariable },
      },
    },
    { match: quoted(APOSTROPHE), greedy: true },
  ],
  keyword: { match: keyword, greedy: true },
  delimiter: { match: delimiter, greedy: true, alias: "punctuation" },
  number: { match: number },
  variable: [
    { match: dollarVariable },
    { match: hashVariable },
    { match: memberVariable },
    { match: indexVariable },
  ],
  function: { match: func },
  "attr-name": { match: attrName },
  boolean: { match: words(["false", "no", "off", "on", "true", "yes"]) },
  punctuation: { match: punctuation },
  operator: [
    { match: symbolOperator },
    { match: isOperator },
    {
      match: words([
        "and",
        "eq",
        "gte",
        "ge",
        "gt",
        "lte",
        "le",
        "lt",
        "mod",
        "neq",
        "ne",
        "not",
        "or",
      ]),
    },
  ],
} satisfies Grammar);

/**
 * Per-position results of the tag pattern's scans in one code, for scans longer than
 * `MEMO_AFTER` steps: a table per kind of scan (the two quotes, the three levels), the result + 2
 * (0: unknown) at the positions looked up again (see `tagString`, `groupEnd`).
 */
class TagMemos {
  private tables: Array<Int32Array | undefined> = [];
  constructor(private readonly n: number) {}
  /** The table of a kind, if any scan of that kind recorded. */
  get(kind: number): Int32Array | undefined {
    return this.tables[kind];
  }
  table(kind: number): Int32Array {
    return (this.tables[kind] ??= new Int32Array(this.n + 1));
  }
}

const SINGLE_QUOTED = 0;
const DOUBLE_QUOTED = 1;

/** Whether a scan in a tag can rejoin another at `i`: just after a quote or a brace. */
function isRejoin(code: string, i: number): boolean {
  const c = code.charCodeAt(i - 1);
  return c === QUOTE || c === APOSTROPHE || c === OPEN_BRACE || c === CLOSE_BRACE;
}

/**
 * Where the quoted string whose body starts at `k` in a tag ends (the closing quote + 1), or -1:
 * `"(?:\\.|[^"\\\r\n])*"` as in the grammar. The same from a position wherever it started:
 * remembered just after the quotes it passed (as in `stringBody`).
 */
function tagString(code: string, k: number, quote: number, memos: TagMemos): number {
  const n = code.length;
  const kind = quote === QUOTE ? DOUBLE_QUOTED : SINGLE_QUOTED;
  const table = memos.get(kind);
  let path: number[] | undefined;
  let steps = 0;
  let result: number;
  for (let i = k; ; steps++) {
    if (code.charCodeAt(i - 1) === quote) {
      const known = table ? table[i]! : 0;
      if (known !== 0) {
        result = known - 2;
        break;
      }
      (path ??= []).push(i);
    }
    if (i >= n) {
      result = -1;
      break;
    }
    const c = code.charCodeAt(i);
    if (c === quote) {
      result = i + 1;
      break;
    }
    if (c === BACKSLASH) {
      if (i + 1 >= n || isLineTerminator(code.charCodeAt(i + 1))) {
        result = -1;
        break;
      }
      i += 2;
    } else if (c === 0x0a || c === 0x0d) {
      result = -1;
      break;
    } else i++;
  }
  if (path && steps > MEMO_AFTER) {
    const t = memos.table(kind);
    for (const p of path) t[p] = result + 2;
  }
  return result;
}

/**
 * The body of a `{…}` at nesting `level` (1 to 3) from `i`: `(?:[^{}"']|<str>|\{…\})*\}`, the end
 * after its `}`, or -1. Each item starts with a different character, a string or a group is
 * determined by its start, and giving an item back leaves a character that isn't `}` next: the
 * first way through is the only one, and where it fails the group fails.
 *
 * The same from a position wherever the group started (at this level), so a long scan is
 * remembered where another can rejoin it: a start (after a `{`), and the end of a string or a
 * group (two scans out of step, one inside a string or group where the other isn't, fall in
 * step at the end of one: `"{""a\"b"` repeated, each `{` in a string starts a block of its own).
 */
function groupEnd(code: string, i: number, level: number, memos: TagMemos): number {
  const n = code.length;
  const kind = 1 + level;
  const table = memos.get(kind);
  let path: number[] | undefined;
  let steps = 0;
  let result: number;
  for (let k = i; ; steps++) {
    if (isRejoin(code, k)) {
      const known = table ? table[k]! : 0;
      if (known !== 0) {
        result = known - 2;
        break;
      }
      (path ??= []).push(k);
    }
    if (k >= n) {
      result = -1;
      break;
    }
    const c = code.charCodeAt(k);
    if (c === CLOSE_BRACE) {
      result = k + 1;
      break;
    }
    if (c === QUOTE || c === APOSTROPHE) k = tagString(code, k + 1, c, memos);
    else if (c === OPEN_BRACE) k = level === 3 ? -1 : groupEnd(code, k + 1, level + 1, memos);
    else k++;
    if (k < 0) {
      result = -1;
      break;
    }
  }
  if (path && steps > MEMO_AFTER) {
    const t = memos.table(kind);
    for (const p of path) t[p] = result + 2;
  }
  return result;
}

/**
 * prism-smarty.js's `smartyPattern` (`g`): at the first `{` from which one matches, a comment
 * `\{\*[\s\S]*?\*\}` (to the first `*}`), else `\{php\}[\s\S]*?\{\/php\}` (to the first
 * `{/php}`), else a block of up to three levels of braces with quoted strings. The next `*}` and
 * `{/php}` are kept between calls (the starts only grow), and the scans of strings and groups
 * are memoized for the code (a `{` in a string starts a block of its own that scans the same
 * code: `"{""a\"b"` repeated was quadratic, as in Prism).
 */
export function smartyTags(): Matcher {
  let commentClose = -2;
  let phpClose = -2;
  let memos: TagMemos | undefined;
  return (code, from): Match | null => {
    memos ??= new TagMemos(code.length);
    for (let p = code.indexOf("{", from); p >= 0; p = code.indexOf("{", p + 1)) {
      if (code.charCodeAt(p + 1) === 0x2a) {
        if (commentClose !== -1 && commentClose < p + 2) commentClose = code.indexOf("*}", p + 2);
        if (commentClose >= 0) return { index: p, length: commentClose + 2 - p };
      }
      if (code.startsWith("{php}", p)) {
        if (phpClose !== -1 && phpClose < p + 5) phpClose = code.indexOf("{/php}", p + 5);
        if (phpClose >= 0) return { index: p, length: phpClose + 6 - p };
      }
      const e = groupEnd(code, p + 1, 1, memos);
      if (e >= 0) return { index: p, length: e - p };
    }
    return null;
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
  prism: "smarty",
  grammar: smarty,
  tokenize: (text, name) =>
    tokenizeTemplating(text, name, "smarty", smarty, smartyTags, literalFilter()),
};
