// Apache Velocity as Obsidian has it: prism-velocity.js, which extends markup (a deep copy, with
// `style` and `script` already in it) and inserts its own types before `comment`. Its `tag`'s
// `attr-value` gets `rest: velocity` (the whole language), and the copy's doctype internal subset
// is velocity too (the copy refers to the copy). Token types in Obsidian's order.
//
// `directive` and `variable` share the lookbehind `(^|[^\\](?:\\\\)*)`: the `#` or `$` after an
// even run of backslashes that follows a character that isn't one (or the `#`/`$` at 0). The
// match starts at that character, so it has to be at `from` or later. The inner patterns
// (`velocity` in prism-velocity.js: inside `variable`, and `directive`'s `rest`) have no `i` flag;
// `directive` and `variable` have it (ASCII letters only, no `u`).
import { at, isDigit, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { located, memo, memoized, nextLineEnd, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";
import { doctypeInside, markup } from "./markup";

const BACKSLASH = 0x5c;
const HASH = 0x23;
const BANG = 0x21;
const AT = 0x40;
const OPEN_BRACE = 0x7b;
const CLOSE_BRACE = 0x7d;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const OPEN_BRACKET = 0x5b;
const DOT = 0x2e;
const DASH = 0x2d;

/** `[a-z]` with the `i` flag (no `u`: ASCII letters only). */
const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-z]` without `i`. */
const isLower = (c: number) => c >= 0x61 && c <= 0x7a;
/** `[\w-]` */
const isNameChar = (c: number) => isWord(c) || c === DASH;

/** `[\w-]*` at `i`: the end. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
  return i;
}

/** An end on the text `text` is a fragment of (at `offset`), mapped back: -1 past the fragment. */
function inFragment(e: number, offset: number, length: number): number {
  return e >= 0 && e <= offset + length ? e - offset : -1;
}

/**
 * `(^|[^\\](?:\\\\)*)` before the `#` or `$` at `q`, starting at `from` or later: the backslashes
 * before `q` are an even run after a character that isn't one (greedy pairs: an odd run leaves a
 * backslash where the `#` should be, and giving pairs back leaves one too), or `q` is 0.
 */
function escapedFree(text: string, q: number, from: number): boolean {
  if (q === 0) return from === 0;
  let k = q - 1;
  while (k >= from && text.charCodeAt(k) === BACKSLASH) k--;
  return k >= from && (q - 1 - k) % 2 === 0;
}

// --------------------------------------------------------------------------- unparsed, comments

/**
 * `(^|[^\\])OPEN[\s\S]*?CLOSE` (greedy): the first `open` not after a backslash, to the first
 * `close` after it. Without a `close` after one, there is none after a later one either.
 */
function delimited(open: string, close: string): Matcher {
  return (text, from) => {
    for (
      let q = nextOccurrence(text, open, from === 0 ? 0 : from + 1);
      q >= 0;
      q = nextOccurrence(text, open, q + 1)
    ) {
      if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
      const c = nextOccurrence(text, close, q + open.length);
      if (c < 0) return null;
      return { index: q, length: c + close.length - q };
    }
    return null;
  };
}

/** `(^|[^\\])##.*` (greedy) */
const lineComment: Matcher = (text, from) => {
  for (
    let q = nextOccurrence(text, "##", from === 0 ? 0 : from + 1);
    q >= 0;
    q = nextOccurrence(text, "##", q + 1)
  ) {
    if (q > 0 && text.charCodeAt(q - 1) === BACKSLASH) continue;
    return { index: q, length: nextLineEnd(text, q + 2) - q };
  }
  return null;
};

/** `^#\[\[|\]\]#$` (no `m`) */
const unparsedPunctuation: Matcher = (text, from) => {
  if (from === 0 && text.startsWith("#[[")) return { index: 0, length: 3 };
  const s = text.length - 3;
  return s >= from && text.endsWith("]]#") ? { index: s, length: 3 } : null;
};

// ------------------------------------------------------------------------------------ directive

/**
 * `(?:[^()]|\([^()]*\))*\)` from `b` (after a `(`): the end, or -1. Every unit has one way to
 * match, and giving units back leaves a `(` or a character other than `)` next: the loop's own
 * stop has to be a `)`. Where it stops doesn't depend on where it started: memoized by paren, on
 * the text this one is a fragment of.
 */
function argumentsEnd(text: string, b: number): number {
  const [root, offset] = located(text);
  const nextParen = (k: number) => {
    const o = nextOccurrence(root, "(", k);
    const c = nextOccurrence(root, ")", k);
    return o < 0 ? c : c < 0 ? o : Math.min(o, c);
  };
  const e = memoized(memo(root, "velocity-arguments"), b + offset, (k) => {
    const p = nextParen(k);
    if (p < 0) return { done: -1 };
    if (root.charCodeAt(p) === CLOSE_PAREN) return { done: p + 1 };
    // a nested `([^()]*)`
    const n = nextParen(p + 1);
    return n >= 0 && root.charCodeAt(n) === CLOSE_PAREN ? n + 1 : { done: -1 };
  });
  return inFragment(e, offset, text.length);
}

/**
 * `#@?(?:[a-z][\w-]*|\{[a-z][\w-]*\})(?:\s*\((?:[^()]|\([^()]*\))*\))?` (i flag) at `q` (a `#`):
 * the end, or -1. Without a name after `@`, giving the `@` back leaves `@` where the name should
 * be. The optional arguments are taken when they close.
 */
function directiveEnd(text: string, q: number): number {
  let k = q + 1;
  if (at(text, k) === AT) k++;
  const c = at(text, k);
  if (isLetter(c)) k = nameEnd(text, k + 1);
  else if (c === OPEN_BRACE && isLetter(at(text, k + 1))) {
    const j = nameEnd(text, k + 2);
    if (at(text, j) !== CLOSE_BRACE) return -1;
    k = j + 1;
  } else return -1;
  const s = skipSpace(text, k);
  if (at(text, s) === OPEN_PAREN) {
    const e = argumentsEnd(text, s + 1);
    if (e >= 0) return e;
  }
  return k;
}

const directive: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "#", from); q >= 0; q = nextOccurrence(text, "#", q + 1)) {
    if (!escapedFree(text, q, from)) continue;
    const e = directiveEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `^#@?(?:[a-z][\w-]*|\{[a-z][\w-]*\})|\bin\b` (no `i`) */
const keyword: Matcher = (text, from) => {
  if (from === 0 && at(text, 0) === HASH) {
    // without a name after `@`, the `@` given back is where the name should be
    const k = at(text, 1) === AT ? 2 : 1;
    const c = at(text, k);
    if (isLower(c)) return { index: 0, length: nameEnd(text, k + 1) };
    if (c === OPEN_BRACE && isLower(at(text, k + 1))) {
      const j = nameEnd(text, k + 2);
      if (at(text, j) === CLOSE_BRACE) return { index: 0, length: j + 1 };
    }
  }
  for (let s = text.indexOf("in", from); s >= 0; s = text.indexOf("in", s + 1)) {
    if (!isWord(at(text, s - 1)) && !isWord(at(text, s + 2))) return { index: s, length: 2 };
  }
  return null;
};

// ------------------------------------------------------------------------------------- variable

/** `(?:\([^)]*\))?` at `k`: the end. */
function optionalCall(text: string, k: number): number {
  if (at(text, k) !== OPEN_PAREN) return k;
  const c = nextOccurrence(text, ")", k + 1);
  return c < 0 ? k : c + 1;
}

/**
 * `\$!?(?:[a-z][\w-]*(?:\([^)]*\))?(?:\.[a-z][\w-]*(?:\([^)]*\))?|\[[^\]]+\])*|\{[^}]+\})` (i flag)
 * at `q` (a `$`): the end, or -1. Everything after the first letter is optional and nothing
 * follows the pattern, so each quantifier keeps what it takes (`[^)]*` up to the first `)`,
 * `[^\]]+` up to the first `]` if it isn't the next character).
 */
function variableEnd(text: string, q: number): number {
  let k = q + 1;
  if (at(text, k) === BANG) k++;
  const c = at(text, k);
  if (isLetter(c)) {
    k = optionalCall(text, nameEnd(text, k + 1));
    for (;;) {
      const d = at(text, k);
      if (d === DOT && isLetter(at(text, k + 1))) {
        k = optionalCall(text, nameEnd(text, k + 2));
        continue;
      }
      if (d === OPEN_BRACKET) {
        const e = nextOccurrence(text, "]", k + 1);
        if (e > k + 1) {
          k = e + 1;
          continue;
        }
      }
      return k;
    }
  }
  if (c === OPEN_BRACE) {
    const e = nextOccurrence(text, "}", k + 1);
    if (e > k + 1) return e + 1;
  }
  return -1;
}

const variableMatch: Matcher = (text, from) => {
  for (let q = nextOccurrence(text, "$", from); q >= 0; q = nextOccurrence(text, "$", q + 1)) {
    if (!escapedFree(text, q, from)) continue;
    const e = variableEnd(text, q);
    if (e >= 0) return { index: q, length: e - q };
  }
  return null;
};

/** `([^\w-])[a-z][\w-]*(?=\()` */
const functionName: Matcher = (text, from) => {
  for (let p = from; p + 1 < text.length; p++) {
    if (isNameChar(text.charCodeAt(p)) || !isLower(text.charCodeAt(p + 1))) continue;
    const e = nameEnd(text, p + 2);
    if (at(text, e) === OPEN_PAREN) return { index: p + 1, length: e - p - 1 };
    // the name's characters are no lookbehind character
    p = e - 1;
  }
  return null;
};

// -------------------------------------------------------------------------------- inner patterns

/** `"[^"]*"|'[^']*'` (greedy): the first quote that has a close. */
const quoted: Matcher = (text, from) => {
  let d = nextOccurrence(text, '"', from);
  let s = nextOccurrence(text, "'", from);
  while (d >= 0 || s >= 0) {
    if (d >= 0 && (s < 0 || d < s)) {
      const e = nextOccurrence(text, '"', d + 1);
      if (e >= 0) return { index: d, length: e + 1 - d };
      d = -1; // no later `"` has a close either
    } else {
      const e = nextOccurrence(text, "'", s + 1);
      if (e >= 0) return { index: s, length: e + 1 - s };
      s = -1;
    }
  }
  return null;
};

/** `\b\d+\b` */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isDigit(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < text.length && isDigit(text.charCodeAt(e))) e++;
    if (!isWord(at(text, s - 1)) && !isWord(at(text, e))) return { index: s, length: e - s };
    s = e - 1;
  }
  return null;
};

const OPERATOR_WORDS = ["eq", "ge", "gt", "le", "lt", "ne", "not"];

/** `\b(?:eq|g[et]|l[et]|n(?:e|ot))\b` at `i`: the length, or 0. */
function operatorWord(text: string, i: number): number {
  if (isWord(at(text, i - 1))) return 0;
  for (const w of OPERATOR_WORDS) {
    if (text.startsWith(w, i) && !isWord(at(text, i + w.length))) return w.length;
  }
  return 0;
}

/** `[=!<>]=?|[+*\/%-]|&&|\|\||\.\.|\b(?:eq|g[et]|l[et]|n(?:e|ot))\b` */
const operator: Matcher = (text, from) => {
  for (let i = from; i < text.length; i++) {
    const c = text[i]!;
    switch (c) {
      case "=":
      case "!":
      case "<":
      case ">":
        return { index: i, length: text[i + 1] === "=" ? 2 : 1 };
      case "+":
      case "*":
      case "/":
      case "%":
      case "-":
        return { index: i, length: 1 };
      case "&":
      case "|":
      case ".":
        if (text[i + 1] === c) return { index: i, length: 2 };
        break;
      case "e":
      case "g":
      case "l":
      case "n": {
        const n = operatorWord(text, i);
        if (n) return { index: i, length: n };
        break;
      }
    }
  }
  return null;
};

// -------------------------------------------------------------------------------------- grammar

const string: Pattern = { match: quoted, greedy: true };
const numberPattern: Pattern = { match: number };
const boolean: Pattern = { match: words(["false", "true"]) };
const punctuation: Pattern = { match: oneOf("(){}[]:,.") };

const variable: Pattern = {
  match: variableMatch,
  inside: {
    string,
    function: { match: functionName },
    number: numberPattern,
    boolean,
    punctuation,
  },
};

/** prism-velocity.js's `velocity` object: `directive`'s `rest`. */
const inner: Grammar = {
  variable,
  string,
  number: numberPattern,
  boolean,
  operator: { match: operator },
  punctuation,
};

type MarkupTag = Pattern & {
  inside: Grammar & { "attr-value": Pattern & { inside: Grammar } };
};
const markupTag = markup.tag as MarkupTag;
const attrValue = markupTag.inside["attr-value"];

export const velocity: Grammar = {};
Object.assign(velocity, {
  unparsed: {
    match: delimited("#[[", "]]#"),
    greedy: true,
    inside: { punctuation: { match: unparsedPunctuation } },
  },
  "velocity-comment": [
    { match: delimited("#*", "*#"), greedy: true, alias: "comment" },
    { match: lineComment, greedy: true, alias: "comment" },
  ],
  directive: {
    match: directive,
    inside: {
      keyword: { match: keyword, inside: { punctuation: { match: oneOf("{}") } } },
      rest: inner,
    },
  },
  variable,
  comment: markup.comment,
  prolog: markup.prolog,
  // markup's, but its internal subset is velocity here (Prism's copy refers to the copy)
  doctype: { ...(markup.doctype as Pattern), inside: doctypeInside(velocity) },
  style: markup.style,
  script: markup.script,
  cdata: markup.cdata,
  // markup's, with velocity in attribute values
  tag: {
    ...markupTag,
    inside: {
      ...markupTag.inside,
      "attr-value": { ...attrValue, inside: { ...attrValue.inside, rest: velocity } },
    },
  },
  entity: markup.entity,
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "velocity", grammar: velocity };
