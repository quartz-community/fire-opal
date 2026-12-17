// XQuery as Obsidian has it (prism-xquery.js): markup extended (a deep copy of markup with
// `style`, `script` and the special attributes), with its own tag pattern (attribute values may
// hold `{…}` expressions, which are XQuery again) and XQuery's token types after markup's. The
// after-tokenize hook turns text between an opening tag and its closing tag into `plain-text`.
import { at, isDigit, isLineTerminator, isSpace, isWord, skipSpace } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf } from "../core/match";
import { memo, nextLineEnd, nextOccurrence } from "../core/textindex";
import { Token, type TokenStream } from "../core/token";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** A per-text map: the shared memo for a long text, a new one for a short text. */
function mapFor(text: string, name: string): Map<number, number> {
  return memo(text, name)() ?? new Map();
}

// --------------------------------------------------------------------------------- braces

/**
 * `<BR>` at `i`: `\{(?!\{)(?:\{(?:\{[^{}]*\}|[^{}])*\}|[^{}])+\}`, three levels, the first with at
 * least one item and no `{` right after its `{`. Every step is forced (a `{` can only open a
 * group, a `}` can only close one), so it has one end or none: the end, or -1.
 */
function bracesEnd(text: string, i: number): number {
  if (!is(text, i, "{") || is(text, i + 1, "{")) return -1;
  let depth = 1;
  let k = i + 1;
  if (is(text, k, "}")) return -1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === 0x7b) {
      if (depth === 3) return -1;
      depth++;
    } else if (c === 0x7d) {
      if (--depth === 0) return k + 1;
    }
    k++;
  }
  return -1;
}

// ------------------------------------------------------------------------------- quoted values

/**
 * The quoted value `("|')(?:\\[\s\S]|<BR>|(?!\1)[^\\])*\1`, searched the way the regex
 * backtracks. Its body is forced except at a `{` that starts a `<BR>`: the regex takes the braces
 * first and, if what follows fails, the `{` as a plain character. Each state (a position in a
 * body with its quote, or a position after an attribute in the tag) leads to the same result
 * wherever it was reached from, so a depth-first search that remembers each state's result
 * gives the regex's first success in its own order, in linear time (the regex itself is
 * exponential in the number of `{…}` before a failure).
 *
 * States: `3 * k` is the rest of the tag from `k` (after the name or an attribute), `3 * k + 1`
 * a `"` body at `k`, `3 * k + 2` a `'` body at `k`.
 */
type Expand = (state: number) => number[] | { done: number };

function search(root: number, expand: Expand, results: Map<number, number>): number {
  const known = results.get(root);
  if (known !== undefined) return known;
  const first = expand(root);
  if (!Array.isArray(first)) {
    results.set(root, first.done);
    return first.done;
  }
  const states: number[] = [root];
  const kids: number[][] = [first];
  const next: number[] = [0];
  while (states.length > 0) {
    const top = states.length - 1;
    const list = kids[top]!;
    if (next[top]! >= list.length) {
      results.set(states[top]!, -1);
      states.pop();
      kids.pop();
      next.pop();
      if (next.length > 0) next[next.length - 1]!++;
      continue;
    }
    const child = list[next[top]!]!;
    let r = results.get(child);
    if (r === undefined) {
      const e = expand(child);
      if (Array.isArray(e)) {
        states.push(child);
        kids.push(e);
        next.push(0);
        continue;
      }
      r = e.done;
      results.set(child, r);
    }
    if (r >= 0) {
      for (const s of states) results.set(s, r);
      return r;
    }
    next[top]!++;
  }
  return -1;
}

/**
 * A body state at `k` with quote `q` (code): its children. `close(k)` is what the closing quote
 * at `k` leads to.
 */
function bodyChildren(
  text: string,
  k: number,
  q: number,
  body: (k: number) => number,
  close: (k: number) => number[] | { done: number },
): number[] | { done: number } {
  // plain characters up to the next quote, backslash or `{` are forced
  let j = k;
  for (; j < text.length; j++) {
    const c = text.charCodeAt(j);
    if (c === q || c === 0x5c || c === 0x7b) break;
  }
  if (j >= text.length) return { done: -1 };
  if (j > k) return [body(j)];
  const c = text.charCodeAt(j);
  if (c === q) return close(j);
  if (c === 0x5c) return j + 1 < text.length ? [body(j + 2)] : { done: -1 };
  // `{`: the braces first, then the `{` as a plain character
  const b = bracesEnd(text, j);
  return b >= 0 ? [body(b), body(j + 1)] : [body(j + 1)];
}

/** `[^\s>\/=]` */
const isAttrNameChar = (c: number) => !isSpace(c) && c !== 0x3e && c !== 0x2f && c !== 0x3d;

/** `[^\s'">=]` */
const isUnquotedChar = (c: number) =>
  !isSpace(c) && c !== 0x27 && c !== 0x22 && c !== 0x3e && c !== 0x3d;

/**
 * The rest of the tag from `e`: `(?:\s+[^\s>\/=]+(?:=VALUE)?)*\s*\/?>`. Spaces, names and unquoted
 * values are as long as they can be (a shorter one is followed by a character nothing after it
 * accepts); after spaces and a name character only another attribute can follow.
 */
function restChildren(text: string, e: number): number[] | { done: number } {
  const s = skipSpace(text, e);
  if (s > e && s < text.length && isAttrNameChar(text.charCodeAt(s))) {
    let a = s + 1;
    while (a < text.length && isAttrNameChar(text.charCodeAt(a))) a++;
    if (!is(text, a, "=")) return [3 * a];
    const v = a + 1;
    const c = at(text, v);
    if (c === 0x22) return [3 * (v + 1) + 1];
    if (c === 0x27) return [3 * (v + 1) + 2];
    let u = v;
    while (u < text.length && isUnquotedChar(text.charCodeAt(u))) u++;
    return u > v ? [3 * u] : { done: -1 };
  }
  if (is(text, s, ">")) return { done: s + 1 };
  return is(text, s, "/") && is(text, s + 1, ">") ? { done: s + 2 } : { done: -1 };
}

function tagExpand(text: string): Expand {
  return (state) => {
    const kind = state % 3;
    const k = (state - kind) / 3;
    if (kind === 0) return restChildren(text, k);
    const q = kind === 1 ? 0x22 : 0x27;
    return bodyChildren(
      text,
      k,
      q,
      (j) => 3 * j + kind,
      (j) => [3 * (j + 1)],
    );
  };
}

/**
 * `<\/?(?!\d)[^\s>\/=$<%]+(?:\s+[^\s>\/=]+(?:=(?:QUOTED|[^\s'">=]+))?)*\s*\/?>`: the name is as
 * long as it can be (what follows a shorter one is a name character), then the rest.
 */
const tag: Matcher = (text, from) => {
  const results = mapFor(text, "xquery-tag");
  const expand = tagExpand(text);
  for (let s = nextOccurrence(text, "<", from); s >= 0; s = nextOccurrence(text, "<", s + 1)) {
    let k = s + 1;
    if (is(text, k, "/")) k++;
    if (isDigit(at(text, k))) continue;
    const nameStart = k;
    while (k < text.length) {
      const c = text.charCodeAt(k);
      if (
        isSpace(c) ||
        c === 0x3e ||
        c === 0x2f ||
        c === 0x3d ||
        c === 0x24 ||
        c === 0x3c ||
        c === 0x25
      )
        break;
      k++;
    }
    if (k === nameStart) continue;
    const end = search(3 * k, expand, results);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `=(?:QUOTED|[^\s'">=]+)` inside a tag: the first closing quote in the regex's order. */
const attrValue: Matcher = (text, from) => {
  const expand: Expand = (state) => {
    const kind = state % 3;
    const k = (state - kind) / 3;
    return bodyChildren(
      text,
      k,
      kind === 1 ? 0x22 : 0x27,
      (j) => 3 * j + kind,
      (j) => ({ done: j + 1 }),
    );
  };
  let results: Map<number, number> | undefined;
  for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
    const v = s + 1;
    const c = at(text, v);
    if (c === 0x22 || c === 0x27) {
      results ??= mapFor(text, "xquery-attr-value");
      const end = search(3 * (v + 1) + (c === 0x22 ? 1 : 2), expand, results);
      if (end >= 0) return { index: s, length: end - s };
      continue;
    }
    let u = v;
    while (u < text.length && isUnquotedChar(text.charCodeAt(u))) u++;
    if (u > v) return { index: s, length: u - s };
  }
  return null;
};

/** `<BR>`: the first `{` that starts one. */
const expression: Matcher = (text, from) => {
  for (let s = text.indexOf("{", from); s >= 0; s = text.indexOf("{", s + 1)) {
    const e = bracesEnd(text, s);
    if (e >= 0) return { index: s, length: e - s };
  }
  return null;
};

// ------------------------------------------------------------------------ XQuery's own patterns

/** `\(:[\s\S]*?:\)`: a later `(:` has no `:)` after it either. */
const xqueryComment: Matcher = (text, from) => {
  const s = nextOccurrence(text, "(:", from);
  if (s < 0) return null;
  const close = nextOccurrence(text, ":)", s + 2);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/**
 * `(["'])(?:\1\1|(?!\1)[\s\S])*\1`: a doubled quote is part of the string, so the body reads runs
 * of the quote: an odd run closes it (at the run's last quote). Without one (every run to the end
 * of the text is even), the regex gives back the last pair and closes on its first quote: the
 * string ends before the text's last quote. Where the scan from a position ends doesn't depend
 * on where it started.
 */
function stringClose(text: string, q: string, b: number): number {
  const code = q.charCodeAt(0);
  const results = mapFor(text, q === '"' ? "xquery-string-dq" : "xquery-string-sq");
  const path: number[] = [];
  let k = b;
  let r: number;
  for (;;) {
    const known = results.get(k);
    if (known !== undefined) {
      r = known;
      break;
    }
    path.push(k);
    const j = nextOccurrence(text, q, k);
    if (j < 0) {
      r = -1;
      break;
    }
    let e = j + 1;
    while (e < text.length && text.charCodeAt(e) === code) e++;
    if ((e - j) % 2 === 1) {
      r = e;
      break;
    }
    k = e;
  }
  for (const p of path) results.set(p, r);
  return r;
}

function stringAt(text: string, q: string, s: number): number {
  const close = stringClose(text, q, s + 1);
  if (close >= 0) return close;
  const last = lastOccurrence(text, q);
  return last > s ? last : -1;
}

/** The last `q` in `text`, or -1 (looked up once per text). */
function lastOccurrence(text: string, q: string): number {
  const m = mapFor(text, "xquery-last-quote");
  const key = q.charCodeAt(0);
  let r = m.get(key);
  if (r === undefined) {
    r = text.lastIndexOf(q);
    m.set(key, r);
  }
  return r;
}

const string: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    const q = d >= 0 && (s < 0 || d < s) ? '"' : "'";
    const i = q === '"' ? d : s;
    const end = stringAt(text, q, i);
    if (end >= 0) return { index: i, length: end - i };
    // no `q` after `i`: none of the later ones starts a string either
    if (q === '"') d = -1;
    else s = -1;
  }
  return null;
};

/** `\(#.+?#\)`: the first `#)` after at least one character, on the same line. */
const extension: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "(#", from); s >= 0; s = nextOccurrence(text, "(#", s + 1)) {
    if (s + 2 >= text.length || isLineTerminator(text.charCodeAt(s + 2))) continue;
    const close = nextOccurrence(text, "#)", s + 3);
    if (close < 0) return null;
    if (nextLineEnd(text, s + 2) >= close) return { index: s, length: close + 2 - s };
  }
  return null;
};

/** `[-\w:]` */
const isVariableChar = (c: number) => isWord(c) || c === 0x2d || c === 0x3a;

/** `\$[-\w:]+` */
const variable: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    let e = s + 1;
    while (e < text.length && isVariableChar(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/** The axes, longest first among those that can end at the same place. */
const AXES = [
  "ancestor-or-self",
  "descendant-or-self",
  "following-sibling",
  "preceding-sibling",
  "ancestor",
  "attribute",
  "child",
  "descendant",
  "following",
  "parent",
  "preceding",
  "self",
];

/**
 * `(^|[^-])(?:AXES)(?=::)`: an axis right before `::` (no `\b`: `myself::` has `self`). The
 * earliest start before a `::` wins; the matches before a later `::` start after this one.
 */
const axis: Matcher = (text, from) => {
  for (let c = text.indexOf("::", from); c >= 0; c = text.indexOf("::", c + 1)) {
    for (const w of AXES) {
      const p = c - w.length;
      if (p < from || !text.startsWith(w, p)) continue;
      if (p === 0 || (p - 1 >= from && text.charCodeAt(p - 1) !== 0x2d)) {
        return { index: p, length: w.length };
      }
    }
  }
  return null;
};

/**
 * `(^|[^:-])\b(?:WORDS)\b(?=$|[^:-])`: the first of `list` (in the regex's order) at a start that
 * the text's start or a character other than `:`, `-` and word characters precedes, followed by
 * the end or a character other than `:`, `-` and word characters. Every word starts and ends
 * with a letter.
 */
function wordList(list: readonly string[]): Matcher {
  const byFirst: Array<string[] | undefined> = [];
  for (const w of list) (byFirst[w.charCodeAt(0)] ??= []).push(w);
  const free = (c: number) => !isWord(c) && c !== 0x3a && c !== 0x2d;
  return (text, from) => {
    const n = text.length;
    for (let p = from; p < n; p++) {
      const c = text.charCodeAt(p);
      if (!isWord(c)) continue;
      const candidates = c < 128 ? byFirst[c] : undefined;
      if (candidates && (p === 0 || (p > from && free(text.charCodeAt(p - 1))))) {
        for (const w of candidates) {
          if (!text.startsWith(w, p)) continue;
          const e = p + w.length;
          if (e === n || free(text.charCodeAt(e))) return { index: p, length: w.length };
        }
      }
      // past the word: no start inside it has a non-word character before it
      while (p + 1 < n && isWord(text.charCodeAt(p + 1))) p++;
    }
    return null;
  };
}

const KEYWORD_OPERATORS = [
  "and",
  "castable as",
  "div",
  "eq",
  "except",
  "ge",
  "gt",
  "idiv",
  "instance of",
  "intersect",
  "is",
  "le",
  "lt",
  "mod",
  "ne",
  "or",
  "union",
];

const KEYWORDS = [
  "as",
  "ascending",
  "at",
  "base-uri",
  "boundary-space",
  "case",
  "cast as",
  "collation",
  "construction",
  "copy-namespaces",
  "declare",
  "default",
  "descending",
  "else",
  "empty greatest",
  "empty least",
  "encoding",
  "every",
  "external",
  "for",
  "function",
  "if",
  "import",
  "in",
  "inherit",
  "lax",
  "let",
  "map",
  "module",
  "namespace",
  "no-inherit",
  "no-preserve",
  "option",
  "order by",
  "ordered",
  "ordering",
  "order",
  "preserve",
  "return",
  "satisfies",
  "schema",
  "some",
  "stable",
  "strict",
  "strip",
  "then",
  "to",
  "treat as",
  "typeswitch",
  "unordered",
  "validate",
  "variable",
  "version",
  "where",
  "xquery",
];

const XS_TYPES = [
  "ENTITIES",
  "ENTITY",
  "ID",
  "IDREF",
  "IDREFS",
  "NCName",
  "NMTOKEN",
  "NMTOKENS",
  "NOTATION",
  "Name",
  "QName",
  "anyAtomicType",
  "anyType",
  "anyURI",
  "base64Binary",
  "boolean",
  "byte",
  "date",
  "dateTime",
  "dayTimeDuration",
  "decimal",
  "double",
  "duration",
  "float",
  "gDay",
  "gMonth",
  "gMonthDay",
  "gYear",
  "gYearMonth",
  "hexBinary",
  "int",
  "integer",
  "language",
  "long",
  "negativeInteger",
  "nonNegativeInteger",
  "nonPositiveInteger",
  "normalizedString",
  "positiveInteger",
  "short",
  "string",
  "time",
  "token",
  "unsignedByte",
  "unsignedInt",
  "unsignedLong",
  "unsignedShort",
  "untyped",
  "untypedAtomic",
  "yearMonthDuration",
];

const BUILTINS = [
  "attribute",
  "comment",
  "document",
  "element",
  "processing-instruction",
  "text",
  ...XS_TYPES.map((t) => `xs:${t}`),
];

/** `[\w-]` */
const isNameChar = (c: number) => isWord(c) || c === 0x2d;

/** `[\w-]+(?::[\w-]+)*` at `i` (a name character): its end. */
function qnameEnd(text: string, i: number): number {
  let k = i;
  for (;;) {
    while (k < text.length && isNameChar(text.charCodeAt(k))) k++;
    if (is(text, k, ":") && k + 1 < text.length && isNameChar(text.charCodeAt(k + 1))) k++;
    else return k;
  }
}

/**
 * `[\w-]+(?::[\w-]+)*(?=\s*\()`: only the whole name can be followed by `\s*\(` (giving back
 * leaves a name character or `:` next), and every start inside it has the same end.
 */
const func: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (!isNameChar(text.charCodeAt(p))) continue;
    const e = qnameEnd(text, p);
    if (is(text, skipSpace(text, e), "(")) return { index: p, length: e - p };
    p = e - 1;
  }
  return null;
};

/** `(WORD\s+)[\w-]+(?::[\w-]+)*` */
function afterWord(word: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(word, from); s >= 0; s = text.indexOf(word, s + 1)) {
      const k = s + word.length;
      const n = skipSpace(text, k);
      if (n === k || n >= text.length || !isNameChar(text.charCodeAt(n))) continue;
      return { index: n, length: qnameEnd(text, n) - n };
    }
    return null;
  };
}

/** `\b\d+(?:\.\d+)?(?:E[+-]?\d+)?` */
const number: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    if (!isDigit(text.charCodeAt(p)) || isWord(at(text, p - 1))) continue;
    let e = p + 1;
    while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    if (is(text, e, ".") && isDigit(at(text, e + 1))) {
      e += 2;
      while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    }
    if (is(text, e, "E")) {
      let x = e + 1;
      if (is(text, x, "+") || is(text, x, "-")) x++;
      if (isDigit(at(text, x))) {
        e = x + 1;
        while (e < text.length && isDigit(text.charCodeAt(e))) e++;
      }
    }
    return { index: p, length: e - p };
  }
  return null;
};

/** `[+*=?|@]|\.\.?|:=|!=|<[=<]?|>[=>]?` */
const operator: Matcher = (text, from) => {
  for (let p = from; p < text.length; p++) {
    const c = text[p];
    switch (c) {
      case "+":
      case "*":
      case "=":
      case "?":
      case "|":
      case "@":
        return { index: p, length: 1 };
      case ".":
        return { index: p, length: is(text, p + 1, ".") ? 2 : 1 };
      case ":":
      case "!":
        if (is(text, p + 1, "=")) return { index: p, length: 2 };
        break;
      case "<":
        return { index: p, length: is(text, p + 1, "=") || is(text, p + 1, "<") ? 2 : 1 };
      case ">":
        return { index: p, length: is(text, p + 1, "=") || is(text, p + 1, ">") ? 2 : 1 };
    }
  }
  return null;
};

/** `(\s)-(?=\s)` */
const spacedMinus: Matcher = (text, from) => {
  for (let p = text.indexOf("-", from + 1); p >= 0; p = text.indexOf("-", p + 1)) {
    if (isSpace(text.charCodeAt(p - 1)) && p + 1 < text.length && isSpace(text.charCodeAt(p + 1)))
      return { index: p, length: 1 };
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

type MarkupTagInside = {
  tag: Pattern;
  "special-attr": Pattern[];
  "attr-value": Pattern & { inside: Grammar };
  punctuation: Pattern;
  "attr-name": Pattern;
};
const markupTag = markup.tag as Pattern & { inside: MarkupTagInside };

/** `^="|"$` */
const attrValuePunctuation: Matcher = (text, from): Match | null => {
  if (from === 0 && text.startsWith('="')) return { index: 0, length: 2 };
  const last = text.length - 1;
  return last >= from && text[last] === '"' ? { index: last, length: 1 } : null;
};

function createXquery(): Grammar {
  const grammar: Grammar = {};
  const inner = markupTag.inside;
  Object.assign(grammar, {
    comment: markup.comment,
    prolog: markup.prolog,
    doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(grammar) },
    style: markup.style,
    script: markup.script,
    cdata: markup.cdata,
    tag: {
      match: tag,
      greedy: true,
      inside: {
        tag: inner.tag,
        "special-attr": inner["special-attr"],
        "attr-value": {
          match: attrValue,
          inside: {
            punctuation: { match: attrValuePunctuation },
            entity: markup.entity,
            expression: { match: expression, alias: "language-xquery", inside: grammar },
          },
        },
        punctuation: inner.punctuation,
        "attr-name": inner["attr-name"],
      },
    },
    entity: markup.entity,
    "xquery-comment": { match: xqueryComment, greedy: true, alias: "comment" },
    string: { match: string, greedy: true },
    extension: { match: extension, alias: "symbol" },
    variable: { match: variable },
    axis: { match: axis, alias: "operator" },
    "keyword-operator": { match: wordList(KEYWORD_OPERATORS), alias: "operator" },
    keyword: { match: wordList(KEYWORDS) },
    function: { match: func },
    "xquery-element": { match: afterWord("element"), alias: "tag" },
    "xquery-attribute": { match: afterWord("attribute"), alias: "attr-name" },
    builtin: { match: wordList(BUILTINS) },
    number: { match: number },
    operator: [{ match: operator }, { match: spacedMinus }],
    punctuation: { match: oneOf("[](){},;:/") },
  } satisfies Grammar);
  return grammar;
}

export const xquery = createXquery();

// ------------------------------------------------------------------------------------- the hook

function stringify(token: string | Token | undefined): string {
  if (!token) return "";
  if (typeof token === "string") return token;
  if (typeof token.content === "string") return token.content;
  return token.content.map(stringify).join("");
}

/** `^\s+$` */
function allSpace(text: string): boolean {
  if (text.length === 0) return false;
  for (let i = 0; i < text.length; i++) if (!isSpace(text.charCodeAt(i))) return false;
  return true;
}

/**
 * prism-xquery.js's after-tokenize hook: text between an opening tag and its closing tag, outside
 * `{…}` (not `{{`), is plain text: the tokens found there (except `comment`s) become one
 * `plain-text` token with the text around them, or a string when that is all whitespace.
 *
 * Prism splices the array for every merge; this builds it in one pass (as JSX's hook does): a
 * converted token never changes the state, so the string after it would be converted next and
 * the item before it, when a string or plain text, was converted too: each converted token
 * merges into the output's last item.
 */
export function xqueryHook(tokens: TokenStream): void {
  const out = walk(tokens);
  tokens.length = 0;
  for (const t of out) tokens.push(t);
}

function walk(tokens: TokenStream): TokenStream {
  const out: TokenStream = [];
  const opened: Array<{ tagName: string; openedBraces: number }> = [];
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    let notTagNorBrace = false;
    if (typeof token !== "string") {
      const first = Array.isArray(token.content) ? token.content[0] : undefined;
      const top = opened[opened.length - 1];
      const next = tokens[i + 1];
      const previous = out[out.length - 1];
      if (token.type === "tag" && first && typeof first !== "string" && first.type === "tag") {
        const inner = first.content as TokenStream;
        const punctuation = inner[0];
        if (typeof punctuation !== "string" && punctuation?.content === "</") {
          if (top && top.tagName === stringify(inner[1])) opened.pop();
        } else {
          const content = token.content as TokenStream;
          const last = content[content.length - 1];
          if (typeof last === "string" || last?.content !== "/>") {
            opened.push({ tagName: stringify(inner[1]), openedBraces: 0 });
          }
        }
      } else if (
        top &&
        token.type === "punctuation" &&
        token.content === "{" &&
        (next === undefined ||
          typeof next === "string" ||
          next.type !== "punctuation" ||
          next.content !== "{") &&
        (previous === undefined ||
          typeof previous === "string" ||
          previous.type !== "plain-text" ||
          previous.content !== "{")
      ) {
        top.openedBraces++;
      } else if (
        top &&
        top.openedBraces > 0 &&
        token.type === "punctuation" &&
        token.content === "}"
      ) {
        top.openedBraces--;
      } else if (token.type !== "comment") {
        notTagNorBrace = true;
      }
    }
    const top = opened[opened.length - 1];
    if ((notTagNorBrace || typeof token === "string") && top && top.openedBraces === 0) {
      let plain = stringify(token);
      const previous = out[out.length - 1];
      if (
        previous !== undefined &&
        (typeof previous === "string" || previous.type === "plain-text")
      ) {
        plain = stringify(previous) + plain;
        out.pop();
      }
      out.push(allSpace(plain) ? plain : new Token("plain-text", plain, undefined, plain));
      continue;
    }
    if (typeof token !== "string" && typeof token.content !== "string") {
      token.content = walk(token.content);
    }
    out.push(token);
  }
  return out;
}

export const definition: LanguageDefinition = {
  prism: "xquery",
  grammar: xquery,
  hook: (tokens, name) => {
    if (name === "xquery") xqueryHook(tokens);
  },
};
