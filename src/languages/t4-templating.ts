// T4 text templates as Obsidian has them: prism-t4-templating.js's `createT4`, which T4 (C#),
// T4 (VB) and their aliases are built with (`createT4('csharp')`, `createT4('vbnet')`). Its
// `Prism.languages['t4-templating']` has no token types (only the non-enumerable `createT4`), so
// it is no language of its own here: only the builder, ported pattern for pattern. Every pattern
// is not greedy; `block` runs on the code, the others on a block's text.
import { at, isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { nextOccurrence } from "../core/textindex";

const QUOTE = 0x22;
const APOSTROPHE = 0x27;
const BACKSLASH = 0x5c;
const EQUALS = 0x3d;
const GT = 0x3e;

/**
 * `<#` + `prefix` + `[\s\S]*?#>` (`min` 0) or `<#[\s\S]+?#>` (`min` 1): the first opener at `from`
 * or later, closed by the first `#>` that starts `min` characters or more after it (a `#>`
 * overlapping the opener doesn't close it). If the first opener has no `#>` after it, no later
 * one has.
 */
function delimited(open: string, min: number): Matcher {
  return (text, from) => {
    const q = nextOccurrence(text, open, from);
    if (q < 0) return null;
    const close = nextOccurrence(text, "#>", q + open.length + min);
    return close < 0 ? null : { index: q, length: close + 2 - q };
  };
}

/**
 * `^<#X|#>$` (no `m` flag): the opener at the start of the fragment, else a `#>` that ends it.
 * After a match the rest is a new fragment, whose start is `^` again (`<#<#` gives two openers).
 */
function delimiter(open: string): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith(open)) return { index: 0, length: open.length };
    const close = text.length - 2;
    return close >= from && text.endsWith("#>") ? { index: close, length: 2 } : null;
  };
}

/** `[\s\S]+` */
const content: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

/** The end of `[^\s'">=]+` from `i`, or `i` where it can't start. */
function bareValueEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n) {
    const c = text.charCodeAt(i);
    if (c === QUOTE || c === APOSTROPHE || c === GT || c === EQUALS || isSpace(c)) break;
    i++;
  }
  return i;
}

/**
 * The end of `(?:\\[\s\S]|(?!\1)[^\\])*\1` after the quote `q` (its character `quote`), or -1. The
 * loop takes an escape (a backslash and any character) or any character but the quote and a
 * backslash: it stops at the quote (which closes) or at the end (or a backslash that ends the
 * text). Giving iterations back never helps: no earlier iteration ends before the quote.
 */
function quotedEnd(text: string, q: number, quote: number): number {
  const n = text.length;
  for (let i = q + 1; i < n;) {
    const c = text.charCodeAt(i);
    if (c === quote) return i + 1;
    if (c === BACKSLASH) {
      if (i + 1 >= n) return -1;
      i += 2;
    } else i++;
  }
  return -1;
}

/**
 * `=(?:("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|[^\s'">=]+)`: at each `=`, a quoted value; where none
 * closes, the bare value can't start either (a quote follows the `=`).
 */
const attrValue: Matcher = (text, from) => {
  for (let e = text.indexOf("=", from); e >= 0; e = text.indexOf("=", e + 1)) {
    const c = at(text, e + 1);
    if (c === QUOTE || c === APOSTROPHE) {
      const end = quotedEnd(text, e + 1, c);
      if (end >= 0) return { index: e, length: end - e };
      continue;
    }
    const end = bareValueEnd(text, e + 1);
    if (end > e + 1) return { index: e, length: end - e };
  }
  return null;
};

/** The end of the run of word characters at `i`. */
function wordEnd(text: string, i: number): number {
  const n = text.length;
  while (i < n && isWord(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `\b\w+(?=\s)` (`space` true) or `\b\w+`: a whole word (`\b` before `\w` needs no word character
 * before it), followed by a space where asked for (giving characters back leaves a word character
 * next, never a space).
 */
function word(space: boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      const e = wordEnd(text, i + 1);
      if (!isWord(at(text, i - 1)) && (!space || (e < n && isSpace(text.charCodeAt(e)))))
        return { index: i, length: e - i };
      i = e;
    }
    return null;
  };
}

/** `^=|^["']|["']$` */
const valuePunctuation: Matcher = (text, from) => {
  const n = text.length;
  if (from === 0 && n > 0) {
    const c = text.charCodeAt(0);
    if (c === EQUALS || c === QUOTE || c === APOSTROPHE) return { index: 0, length: 1 };
  }
  const last = text.charCodeAt(n - 1);
  return n - 1 >= from && (last === QUOTE || last === APOSTROPHE)
    ? { index: n - 1, length: 1 }
    : null;
};

/** createBlock: `<#` + prefix + a lazy body + `#>`, its delimiters and its content. */
function createBlock(prefix: string, inside: Grammar, contentAlias?: string): Pattern {
  const open = "<#" + prefix;
  return {
    match: delimited(open, 0),
    alias: "block",
    inside: {
      delimiter: { match: delimiter(open), alias: "important" },
      content: { match: content, inside, alias: contentAlias },
    },
  };
}

/**
 * createT4: a T4 grammar with `inner` (Prism's `Prism.languages[insideLang]`, the same object)
 * in its code blocks, whose content has the alias `language-<insideLang>`.
 */
export function createT4(inner: Grammar, insideLang: string): Grammar {
  const className = "language-" + insideLang;
  // the directive's attributes (`<#@ template language="VB" #>`)
  const directive: Grammar = {
    "attr-value": {
      match: attrValue,
      inside: { punctuation: { match: valuePunctuation } },
    },
    keyword: { match: word(true) },
    "attr-name": { match: word(false) },
  };
  return {
    block: {
      match: delimited("<#", 1),
      inside: {
        directive: createBlock("@", directive),
        expression: createBlock("=", inner, className),
        "class-feature": createBlock("+", inner, className),
        standard: createBlock("", inner, className),
      },
    },
  };
}
