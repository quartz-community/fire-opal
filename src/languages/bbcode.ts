// BBCode as Obsidian has it: prism-bbcode.js (alias `shortcode`; no other component changes it,
// no hook). One top-level token type, `tag`, which isn't greedy.
import { isSpace, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf } from "../core/match";
import { located, memo, memoized, nextOccurrence } from "../core/textindex";
import type { LanguageDefinition } from "./definition";

const BRACKET = 0x5b; // [
const CLOSE = 0x5d; // ]
const SLASH = 0x2f;
const EQUALS = 0x3d;
const DQUOTE = 0x22;
const SQUOTE = 0x27;

/** `[^\s=\]]`: a character of a tag's or an attribute's name. */
const isNameChar = (c: number) => c !== EQUALS && c !== CLOSE && !isSpace(c);

/** `[^\s'"\]=]`: a character of an unquoted value. */
const isBareChar = (c: number) => c !== DQUOTE && c !== SQUOTE && isNameChar(c);

/** The end of the `[^\s=\]]*` that starts at `i`. */
function nameEnd(text: string, i: number): number {
  while (i < text.length && isNameChar(text.charCodeAt(i))) i++;
  return i;
}

/**
 * `"[^"]*"|'[^']*'|[^\s'"\]=]+` at `i`: the end, or -1. A quote takes the next quote of its kind
 * (anything between, line breaks too), and without one nothing (the unquoted value can't start
 * with a quote). The unquoted value is all of its run: what may follow it (`\s`, `]`) isn't in it.
 */
function valueEnd(text: string, i: number): number {
  if (i >= text.length) return -1;
  const c = text.charCodeAt(i);
  if (c === DQUOTE || c === SQUOTE) {
    const close = nextOccurrence(text, c === DQUOTE ? '"' : "'", i + 1);
    return close < 0 ? -1 : close + 1;
  }
  if (!isBareChar(c)) return -1;
  i++;
  while (i < text.length && isBareChar(text.charCodeAt(i))) i++;
  return i;
}

/** `\s*=\s*` + a value at `i`: the end, or -1. */
function assignmentEnd(text: string, i: number): number {
  const k = skipSpace(text, i);
  if (k >= text.length || text.charCodeAt(k) !== EQUALS) return -1;
  return valueEnd(text, skipSpace(text, k + 1));
}

/** `\s*\]` at `i`: the end, or -1. */
function closeEnd(text: string, i: number): number {
  const k = skipSpace(text, i);
  return k < text.length && text.charCodeAt(k) === CLOSE ? k + 1 : -1;
}

/**
 * `(?:\s+[^\s=\]]+\s*=\s*(?:…))*\s*\]` at `i`: the tag's end, or -1. Each iteration has one way
 * to match (`\s+` and the name take all of their runs, as nothing after them may start with
 * their characters), and giving iterations back never helps: after one comes `\s` and then a
 * name character, not `\s*\]`. So the loop takes as many as it can, then needs `\s*\]`.
 *
 * Where the loop from a position ends doesn't depend on the tag it belongs to: memoized on the
 * text the fragment is part of (the pattern isn't greedy, so each match leaves a new fragment, the
 * rest of the text; an attribute list without its `]` holding `[x=y` again and again would
 * otherwise be scanned again from each of them).
 */
function attributesEnd(text: string, i: number): number {
  const [root, offset] = located(text);
  const e = memoized(memo(root, "bbcode-attributes"), i + offset, (k) => {
    if (k < root.length && isSpace(root.charCodeAt(k))) {
      const name = skipSpace(root, k);
      const end = nameEnd(root, name);
      if (end > name) {
        const next = assignmentEnd(root, end);
        if (next >= 0) return next;
      }
    }
    return { done: closeEnd(root, k) };
  });
  // the fragments are the text's suffixes: an end lies inside this one
  return e < 0 ? -1 : e - offset;
}

/**
 * `tag`: `\[\/?[^\s=\]]+(?:\s*=\s*(?:…))?(?:\s+[^\s=\]]+\s*=\s*(?:…))*\s*\]`. The name is all of
 * the run after `[` (`/` is a name character too: `[/]` backs off from `\/?` and takes `/` as
 * the name), so a tag's start decides nothing but where the run ends, and every `[` inside that
 * run fails as it did. The optional `=value` has one way to match, and skipping it after it
 * matched never helps (`\s*=` doesn't start an attribute or `\s*\]`).
 */
const tag: Matcher = (text, from) => {
  for (let s = nextOccurrence(text, "[", from); s >= 0;) {
    const e = nameEnd(text, s + 1);
    if (e > s + 1) {
      const value = assignmentEnd(text, e);
      const end = attributesEnd(text, value >= 0 ? value : e);
      if (end >= 0) return { index: s, length: end - s };
    }
    s = nextOccurrence(text, "[", Math.max(e, s + 1));
  }
  return null;
};

/** `^\[\/?[^\s=\]]+` */
const tagName: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== BRACKET) return null;
  const e = nameEnd(text, 1);
  return e > 1 ? { index: 0, length: e } : null;
};

/** `^\[\/?` */
const tagPunctuation: Matcher = (text, from) => {
  if (from !== 0 || text.charCodeAt(0) !== BRACKET) return null;
  return { index: 0, length: text.charCodeAt(1) === SLASH ? 2 : 1 };
};

/** `=\s*(?:"[^"]*"|'[^']*'|[^\s'"\]=]+)` */
const attrValue: Matcher = (text, from) => {
  for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
    const end = valueEnd(text, skipSpace(text, s + 1));
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/** `^=` */
const equals: Matcher = (text, from) =>
  from === 0 && text.charCodeAt(0) === EQUALS ? { index: 0, length: 1 } : null;

const isQuote = (c: number) => c === DQUOTE || c === SQUOTE;

/** `^(\s*)["']|["']$` (lookbehind): the opening quote after the spaces, or a closing one. */
const quote: Matcher = (text, from) => {
  if (from === 0) {
    const k = skipSpace(text, 0);
    if (k < text.length && isQuote(text.charCodeAt(k))) return { index: k, length: 1 };
  }
  const last = text.length - 1;
  return last >= from && isQuote(text.charCodeAt(last)) ? { index: last, length: 1 } : null;
};

/** `[^\s=\]]+` */
const attrName: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isNameChar(text.charCodeAt(s))) return { index: s, length: nameEnd(text, s) - s };
  }
  return null;
};

export const bbcode: Grammar = {
  tag: {
    match: tag,
    inside: {
      tag: { match: tagName, inside: { punctuation: { match: tagPunctuation } } },
      "attr-value": {
        match: attrValue,
        inside: { punctuation: [{ match: equals }, { match: quote }] },
      },
      punctuation: { match: oneOf("]") },
      "attr-name": { match: attrName },
    },
  },
};

export const definition: LanguageDefinition = { prism: "bbcode", grammar: bbcode };
