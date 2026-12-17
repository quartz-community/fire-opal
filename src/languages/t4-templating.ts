// T4 text templates as Obsidian has them: prism-t4-templating.js's `createT4(insideLang)`, which
// t4-cs (C#) and t4-vb (VB.NET) build their grammars with. A pure function of the inner language:
// a `block` (`<# … #>`) holds a directive (`<#@ … #>`, attributes), an expression (`<#= … #>`), a
// class feature (`<#+ … #>`) or a standard block (`<# … #>`); each has its delimiters (alias
// `important`) and its content, the last three in the inner language (alias `language-<lang>`).
// Every pattern is not greedy, so each runs on the text between tokens.
import { isSpace, isWord } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { nextOccurrence } from "../core/textindex";

/** `<#[\s\S]+?#>`: a `<#`, at least one character, the first `#>` after it. */
const block: Matcher = (text, from) => {
  const s = text.indexOf("<#", from);
  if (s < 0) return null;
  // a later `<#` has no `#>` after it either
  const close = nextOccurrence(text, "#>", s + 3);
  return close < 0 ? null : { index: s, length: close + 2 - s };
};

/** `<#<prefix>[\s\S]*?#>` */
function opened(open: string): Matcher {
  return (text, from) => {
    const s = text.indexOf(open, from);
    if (s < 0) return null;
    const close = nextOccurrence(text, "#>", s + open.length);
    return close < 0 ? null : { index: s, length: close + 2 - s };
  };
}

/** `^<#<prefix>|#>$` (no `m` flag: the fragment's start and end) */
function delimiter(open: string): Matcher {
  return (text, from) => {
    if (from === 0 && text.startsWith(open)) return { index: 0, length: open.length };
    const e = text.length - 2;
    return e >= from && text.endsWith("#>") ? { index: e, length: 2 } : null;
  };
}

/** `[\s\S]+` */
const content: Matcher = (text, from) =>
  from < text.length ? { index: from, length: text.length - from } : null;

const isQuote = (c: number) => c === 0x22 || c === 0x27;

/** `=(?:("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|[^\s'">=]+)` */
const attrValue: Matcher = (text, from) => {
  const n = text.length;
  for (let i = text.indexOf("=", from); i >= 0; i = text.indexOf("=", i + 1)) {
    const q = i + 1 < n ? text.charCodeAt(i + 1) : -1;
    if (isQuote(q)) {
      // each character has one way through the loop: it ends at the first quote not escaped,
      // or at a backslash with nothing after it (no match; the other branch takes no quote)
      let k = i + 2;
      while (k < n) {
        const c = text.charCodeAt(k);
        if (c === q) return { index: i, length: k + 1 - i };
        if (c === 0x5c) {
          if (k + 1 >= n) break;
          k += 2;
        } else k++;
      }
      continue;
    }
    let k = i + 1;
    while (k < n) {
      const c = text.charCodeAt(k);
      if (isSpace(c) || isQuote(c) || c === 0x3e || c === 0x3d) break;
      k++;
    }
    if (k > i + 1) return { index: i, length: k - i };
  }
  return null;
};

/** `^=|^["']|["']$` */
const attrValuePunctuation: Matcher = (text, from) => {
  if (from === 0 && text.length > 0) {
    const c = text.charCodeAt(0);
    if (c === 0x3d || isQuote(c)) return { index: 0, length: 1 };
  }
  const e = text.length - 1;
  return e >= from && isQuote(text.charCodeAt(e)) ? { index: e, length: 1 } : null;
};

/** `\b\w+`, then `follows(end)`: the first word (from its start) that passes. */
function word(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    const n = text.length;
    for (let i = from; i < n; i++) {
      if (!isWord(text.charCodeAt(i))) continue;
      // `\b` at a word character: none before it; inside a word, `\w+` can only end before a
      // word character, where `\s` isn't
      let k = i + 1;
      while (k < n && isWord(text.charCodeAt(k))) k++;
      if ((i === 0 || !isWord(text.charCodeAt(i - 1))) && follows(text, k))
        return { index: i, length: k - i };
      i = k;
    }
    return null;
  };
}

/** `\b\w+(?=\s)` */
const keyword = word((text, end) => end < text.length && isSpace(text.charCodeAt(end)));
/** `\b\w+` */
const attrName = word(() => true);

/** Prism's `createBlock(prefix, inside, contentAlias)`. */
function createBlock(open: string, inside: Grammar, contentAlias?: string): Pattern {
  return {
    match: opened(open),
    alias: "block",
    inside: {
      delimiter: { match: delimiter(open), alias: "important" },
      content: contentAlias
        ? { match: content, inside, alias: contentAlias }
        : { match: content, inside },
    },
  };
}

/**
 * Prism's `createT4(insideLang)`: the T4 grammar over `grammar`, the language `insideLang` (its
 * Prism id, which names the content's alias). A new grammar each call, as in Prism.
 */
export function createT4(grammar: Grammar, insideLang: string): Grammar {
  const className = "language-" + insideLang;
  return {
    block: {
      match: block,
      inside: {
        directive: createBlock("<#@", {
          "attr-value": {
            match: attrValue,
            inside: { punctuation: { match: attrValuePunctuation } },
          },
          keyword: { match: keyword },
          "attr-name": { match: attrName },
        }),
        expression: createBlock("<#=", grammar, className),
        "class-feature": createBlock("<#+", grammar, className),
        standard: createBlock("<#", grammar, className),
      },
    },
  };
}
