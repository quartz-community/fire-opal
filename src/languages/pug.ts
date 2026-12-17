// Pug as Obsidian has it: prism-pug.js. Token types in Obsidian's order. Pug's filters embed the
// languages of its filter list that Obsidian loads before Pug (CoffeeScript, EJS, Handlebars,
// Less, LiveScript, Markdown; not Twig, SCSS or Stylus, which come later): `filter-<name>`
// patterns, inserted before `filter`. No pattern is greedy, and almost all start at a line start
// (`^` with the `m` flag): a matcher walks the lines from `from` on.
import { at, isBoundary, isLineStart, isLineTerminator, isSpace, isWord } from "../core/chars";
import type { Grammar, Match, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { nextOccurrence } from "../core/textindex";
import { coffeescript } from "./coffeescript";
import type { LanguageDefinition } from "./definition";
import { ejs } from "./ejs";
import { handlebars } from "./handlebars";
import { javascript } from "./javascript";
import { less } from "./less";
import { livescript } from "./livescript";
import { markdown } from "./markdown";
import { markup } from "./markup";

const TAB = 0x09;
const LF = 0x0a;
const CR = 0x0d;
const SPACE = 0x20;
const BANG = 0x21;
const HASH = 0x23;
const AMP = 0x26;
const OPEN_PAREN = 0x28;
const CLOSE_PAREN = 0x29;
const PLUS = 0x2b;
const COMMA = 0x2c;
const DASH = 0x2d;
const DOT = 0x2e;
const SLASH = 0x2f;
const COLON = 0x3a;
const LT = 0x3c;
const EQUALS = 0x3d;
const OPEN_BRACE = 0x7b;

/** `[\t ]` */
const isBlank = (c: number) => c === TAB || c === SPACE;
/** `[\w\-]` */
const isWordOrDash = (c: number) => c === DASH || isWord(c);
/** `[\w\-#.]` */
const isTagChar = (c: number) => c === HASH || c === DOT || isWordOrDash(c);

/** `[\t ]*` at `i`: the end. */
function blanksEnd(text: string, i: number): number {
  while (i < text.length && isBlank(text.charCodeAt(i))) i++;
  return i;
}

/** `.*` at `i`: the end (the next line terminator, or the end of the text). */
function lineEnd(text: string, i: number): number {
  while (i < text.length && !isLineTerminator(text.charCodeAt(i))) i++;
  return i;
}

/** Whether `.` matches at `i` (a character that isn't a line terminator). */
function isDot(text: string, i: number): boolean {
  return i < text.length && !isLineTerminator(text.charCodeAt(i));
}

/**
 * `^` (`m` flag) at each line start from `from` on, in order: the first `at(p)` that matches.
 * A line start is the start of the text or the position after any line terminator (so between
 * `\r` and `\n` too).
 */
function eachLine(text: string, from: number, at: (p: number) => Match | null): Match | null {
  let p = isLineStart(text, from) ? from : lineEnd(text, from) + 1;
  while (p <= text.length) {
    const m = at(p);
    if (m) return m;
    p = lineEnd(text, p) + 1;
  }
  return null;
}

/**
 * The indented block after a line, from the line terminator at `q`:
 * `(?:(?:\r?\n|\r(?!\n))(?:\2[\t ].+|\s*?(?=\r?\n|\r)))+` with `\2` = `indent`: lines that are
 * indented deeper than the first, or blank (whitespace up to a `\r` or `\n`; `\s` crosses U+2028).
 * Each repetition is decided as it comes (the loop can stop after any of them), so the end is
 * the last repetition that matched; -1 without one.
 */
function blockEnd(text: string, q: number, indent: string): number {
  const n = text.length;
  let end = -1;
  for (;;) {
    // (?:\r?\n|\r(?!\n))
    const c = at(text, q);
    let k: number;
    if (c === LF) k = q + 1;
    else if (c === CR) k = at(text, q + 1) === LF ? q + 2 : q + 1;
    else break;
    // \2[\t ].+
    const d = k + indent.length;
    if (text.startsWith(indent, k) && d < n && isBlank(text.charCodeAt(d)) && isDot(text, d + 1)) {
      q = end = lineEnd(text, d + 1);
      continue;
    }
    // \s*?(?=\r?\n|\r)
    while (k < n) {
      const e = text.charCodeAt(k);
      if (e === LF || e === CR || !isSpace(e)) break;
      k++;
    }
    const e = at(text, k);
    if (e !== LF && e !== CR) break;
    q = end = k;
  }
  return end;
}

/** `(^([\t ]*))\/\/.*(?:(?:\r?\n|\r)\2[\t ].+)*` (m flag) */
const comment: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (!text.startsWith("//", i)) return null;
    const indent = text.slice(p, i);
    let end = lineEnd(text, i + 2);
    for (;;) {
      // (?:\r?\n|\r)\2[\t ].+ (after `\r\n`, `\r` alone leaves a `\n` that `\2[\t ]` can't take)
      const c = at(text, end);
      let k: number;
      if (c === LF) k = end + 1;
      else if (c === CR) k = at(text, end + 1) === LF ? end + 2 : end + 1;
      else break;
      const d = k + indent.length;
      if (!text.startsWith(indent, k) || d >= text.length || !isBlank(text.charCodeAt(d))) break;
      if (!isDot(text, d + 1)) break;
      end = lineEnd(text, d + 1);
    }
    return { index: i, length: end - i };
  });

/**
 * `(^([\t ]*)script\b.*\.[\t ]*)` + the block (m flag): a `script` line that ends in a `.` (and
 * blanks) at a `\r` or `\n`; the token is the block after it.
 */
const multilineScript: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (!text.startsWith("script", i) || isWord(at(text, i + 6))) return null;
    const e = lineEnd(text, i + 6);
    let k = e;
    while (k > i + 6 && isBlank(text.charCodeAt(k - 1))) k--;
    if (k <= i + 6 || text.charCodeAt(k - 1) !== DOT) return null;
    const end = blockEnd(text, e, text.slice(p, i));
    return end < 0 ? null : { index: e, length: end - e };
  });

/** `(^([\t ]*)):<name>` + the block (m flag): the filter's line has nothing after its name. */
function namedFilter(name: string): Matcher {
  const head = ":" + name;
  return (text, from) =>
    eachLine(text, from, (p) => {
      const i = blanksEnd(text, p);
      if (!text.startsWith(head, i)) return null;
      const end = blockEnd(text, i + head.length, text.slice(p, i));
      return end < 0 ? null : { index: i, length: end - i };
    });
}

/** `(^([\t ]*)):.+` + the block (m flag) */
const filter: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (at(text, i) !== COLON || !isDot(text, i + 1)) return null;
    const end = blockEnd(text, lineEnd(text, i + 1), text.slice(p, i));
    return end < 0 ? null : { index: i, length: end - i };
  });

/**
 * `(^([\t ]*)[\w\-#.]+\.[\t ]*)` + the block (m flag): a run of `[\w\-#.]` that ends in a `.`
 * (after at least one character), then blanks to a `\r` or `\n`.
 */
const multilinePlainText: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    let j = i;
    while (j < text.length && isTagChar(text.charCodeAt(j))) j++;
    if (j - i < 2 || text.charCodeAt(j - 1) !== DOT) return null;
    const e = blanksEnd(text, j);
    const end = blockEnd(text, e, text.slice(p, i));
    return end < 0 ? null : { index: e, length: end - e };
  });

/** `(^[\t ]*)<.+` (m flag) */
const markupLine: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (at(text, i) !== LT || !isDot(text, i + 1)) return null;
    return { index: i, length: lineEnd(text, i + 1) - i };
  });

/**
 * `((?:^|\n)[\t ]*)doctype(?: .+)?` (no m flag: `^` is the start of the text only, and only `\n`
 * starts a line). Each `doctype` has one possible start: back over blanks to a `\n` or the start.
 */
const doctype: Matcher = (text, from) => {
  for (let d = text.indexOf("doctype", from); d >= 0; d = text.indexOf("doctype", d + 1)) {
    let p = d;
    while (p > 0 && isBlank(text.charCodeAt(p - 1))) p--;
    if (p > 0) {
      if (text.charCodeAt(p - 1) !== LF) continue;
      p--;
    }
    if (p < from) continue;
    let end = d + 7;
    if (at(text, end) === SPACE && isDot(text, end + 1)) end = lineEnd(text, end + 1);
    return { index: d, length: end - d };
  }
  return null;
};

const FLOW = ["case", "default", "each", "else", "if", "unless", "when", "while"];

/** `(^[\t ]*)(?:case|…|while)\b(?: .+)?` (m flag) */
const flowControl: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    const w = FLOW.find((f) => text.startsWith(f, i) && isBoundary(text, i + f.length));
    if (!w) return null;
    let end = i + w.length;
    if (at(text, end) === SPACE && isDot(text, end + 1)) end = lineEnd(text, end + 1);
    return { index: i, length: end - i };
  });

/** `^each .+? in\b`: up to the first ` in` (one character on) that ends at a `\b`. */
const each: Matcher = (text, from) => {
  if (from !== 0 || !text.startsWith("each ") || !isDot(text, 5)) return null;
  const limit = lineEnd(text, 5);
  for (let k = text.indexOf(" in", 6); k >= 0 && k < limit; k = text.indexOf(" in", k + 1)) {
    if (!isWord(at(text, k + 3))) return { index: 0, length: k + 3 };
  }
  return null;
};

/** `^(?:case|default|else|if|unless|when|while)\b` */
const branch: Matcher = (text, from) => {
  if (from !== 0) return null;
  for (const f of ["case", "default", "else", "if", "unless", "when", "while"]) {
    if (text.startsWith(f) && isBoundary(text, f.length)) return { index: 0, length: f.length };
  }
  return null;
};

const KEYWORDS = ["append", "block", "extends", "include", "prepend"];

/** `(^[\t ]*)(?:append|block|extends|include|prepend)\b.+` (m flag) */
const keyword: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    const w = KEYWORDS.find((k) => text.startsWith(k, i));
    if (!w) return null;
    const e = i + w.length;
    if (!isDot(text, e) || isWord(text.charCodeAt(e))) return null;
    return { index: i, length: lineEnd(text, e) - i };
  });

/** `(^[\t ]*)mixin .+` (m flag) */
const mixinDeclaration: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (!text.startsWith("mixin ", i) || !isDot(text, i + 6)) return null;
    return { index: i, length: lineEnd(text, i + 6) - i };
  });

/** `^mixin` */
const mixinKeyword: Matcher = (text, from) =>
  from === 0 && text.startsWith("mixin") ? { index: 0, length: 5 } : null;

/**
 * `\w+(?=\s*\(|\s*$)` (no m flag: `$` is the end of the text). Only a whole run can be followed
 * by what the lookahead wants, so the match is the run from `from` (or its start) on.
 */
const mixinFunction: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWord(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < n && isWord(text.charCodeAt(e))) e++;
    let k = e;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    if (k === n || text.charCodeAt(k) === OPEN_PAREN) return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** `(^[\t ]*)\+.+` (m flag) */
const mixinUsage: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (at(text, i) !== PLUS || !isDot(text, i + 1)) return null;
    return { index: i, length: lineEnd(text, i + 1) - i };
  });

/** `^\+\w+` */
const mixinName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== PLUS) return null;
  let e = 1;
  while (e < text.length && isWord(text.charCodeAt(e))) e++;
  return e > 1 ? { index: 0, length: e } : null;
};

/**
 * `(?:&[^(]+)?\([^)]+\)` at `i`: the end, or -1. `[^(]` and `[^)]` take line breaks, so a group
 * can run over lines: the parentheses are found by lookup.
 */
function attributesEnd(text: string, i: number): number {
  let open = i;
  if (at(text, i) === AMP) {
    open = nextOccurrence(text, "(", i + 1);
    if (open < i + 2) return -1;
  } else if (at(text, i) !== OPEN_PAREN) return -1;
  const close = nextOccurrence(text, ")", open + 1);
  return close < open + 2 ? -1 : close + 1;
}

/** `(?:(?:&[^(]+)?\([^)]+\))*` at `i`: the end of the last repetition, or `i`. */
function attributeGroupsEnd(text: string, i: number): number {
  for (let e = attributesEnd(text, i); e >= 0; e = attributesEnd(text, e)) i = e;
  return i;
}

/**
 * `(^[\t ]*script(?:(?:&[^(]+)?\([^)]+\))*[\t ]).+` (m flag): after `script` and its attribute
 * groups, a blank and a character. Giving groups back doesn't help: before each group given back
 * is its `&` or `(`, not a blank.
 */
const script: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    if (!text.startsWith("script", i)) return null;
    const e = attributeGroupsEnd(text, i + 6);
    if (!isBlank(at(text, e)) || !isDot(text, e + 1)) return null;
    return { index: e + 1, length: lineEnd(text, e + 1) - e - 1 };
  });

/**
 * `(?!-)[\w\-#.]*[\w\-]` at `i`: the end, or -1. The run gives back its `#` and `.` at the end;
 * a shorter end has a run character after it, which nothing after this part takes.
 */
function tagNameEnd(text: string, i: number): number {
  if (at(text, i) === DASH) return -1;
  let j = i;
  while (j < text.length && isTagChar(text.charCodeAt(j))) j++;
  while (j > i && !isWordOrDash(text.charCodeAt(j - 1))) j--;
  return j > i ? j : -1;
}

/**
 * `(^[\t ]*(?!-)[\w\-#.]*[\w\-](?:(?:&[^(]+)?\([^)]+\))*\/?[\t ]).+` (m flag): as `script`, after
 * all the groups (an `&` or `(` is neither `/` nor a blank), an optional `/`, a blank and a
 * character.
 */
const plainText: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    const name = tagNameEnd(text, i);
    if (name < 0) return null;
    // only the whole run can be followed by a group, `/` or a blank
    if (isTagChar(at(text, name))) return null;
    let e = attributeGroupsEnd(text, name);
    if (at(text, e) === SLASH) e++;
    if (!isBlank(at(text, e)) || !isDot(text, e + 1)) return null;
    return { index: e + 1, length: lineEnd(text, e + 1) - e - 1 };
  });

/** `(^[\t ]*)(?!-)[\w\-#.]*[\w\-](?:(?:&[^(]+)?\([^)]+\))*\/?:?` (m flag) */
const tag: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    const name = tagNameEnd(text, i);
    if (name < 0) return null;
    let e = attributeGroupsEnd(text, name);
    if (at(text, e) === SLASH) e++;
    if (at(text, e) === COLON) e++;
    return { index: i, length: e - i };
  });

/** `&[^(]+\([^)]+\)` */
const andAttributes: Matcher = (text, from) => {
  for (let s = text.indexOf("&", from); s >= 0; s = text.indexOf("&", s + 1)) {
    const open = nextOccurrence(text, "(", s + 1);
    if (open < 0) return null;
    if (open === s + 1) continue;
    const close = nextOccurrence(text, ")", open + 1);
    if (close < 0) return null;
    if (close === open + 1) continue;
    return { index: s, length: close + 1 - s };
  }
  return null;
};

/** `\([^)]+\)` */
const parenAttributes: Matcher = (text, from) => {
  for (let s = text.indexOf("(", from); s >= 0; s = text.indexOf("(", s + 1)) {
    const close = nextOccurrence(text, ")", s + 1);
    if (close < 0) return null;
    if (close > s + 1) return { index: s, length: close + 1 - s };
  }
  return null;
};

/** `(=\s*(?!\s))(?:\{[^}]*\}|[^,)\r\n]+)` */
const attrValue: Matcher = (text, from) => {
  const n = text.length;
  for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
    let k = s + 1;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    if (k >= n) return null;
    if (text.charCodeAt(k) === OPEN_BRACE) {
      const close = nextOccurrence(text, "}", k + 1);
      if (close >= 0) return { index: k, length: close + 1 - k };
    }
    let e = k;
    while (e < n) {
      const c = text.charCodeAt(e);
      if (c === COMMA || c === CLOSE_PAREN || c === CR || c === LF) break;
      e++;
    }
    if (e > k) return { index: k, length: e - k };
  }
  return null;
};

/** `[\w-]+(?=\s*!?=|\s*[,)])`: as `mixinFunction`, only a whole run's end can qualify. */
const attrName: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s < n; s++) {
    if (!isWordOrDash(text.charCodeAt(s))) continue;
    let e = s + 1;
    while (e < n && isWordOrDash(text.charCodeAt(e))) e++;
    let k = e;
    while (k < n && isSpace(text.charCodeAt(k))) k++;
    const c = at(text, k);
    if (
      c === EQUALS ||
      (c === BANG && at(text, k + 1) === EQUALS) ||
      c === COMMA ||
      c === CLOSE_PAREN
    )
      return { index: s, length: e - s };
    s = e;
  }
  return null;
};

/** A run of characters from `chars`: `[…]+`. */
function runOf(chars: string): Matcher {
  const first = oneOf(chars);
  return (text, from) => {
    const m = first(text, from);
    if (!m) return null;
    let e = m.index + 1;
    while (e < text.length && chars.includes(text[e]!)) e++;
    return { index: m.index, length: e - m.index };
  };
}

/** `#[\w\-]+` or `\.[\w\-]+` */
function prefixed(c: number): Matcher {
  const ch = String.fromCharCode(c);
  return (text, from) => {
    for (let s = text.indexOf(ch, from); s >= 0; s = text.indexOf(ch, s + 1)) {
      let e = s + 1;
      while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
      if (e > s + 1) return { index: s, length: e - s };
    }
    return null;
  };
}

/** `(^[\t ]*(?:-|!?=)).+` (m flag) */
const code: Matcher = (text, from) =>
  eachLine(text, from, (p) => {
    const i = blanksEnd(text, p);
    const c = at(text, i);
    let k: number;
    if (c === DASH || c === EQUALS) k = i + 1;
    else if (c === BANG && at(text, i + 1) === EQUALS) k = i + 2;
    else return null;
    if (!isDot(text, k)) return null;
    return { index: k, length: lineEnd(text, k) - k };
  });

/** `^:[\w-]+` */
const filterName: Matcher = (text, from) => {
  if (from !== 0 || at(text, 0) !== COLON) return null;
  let e = 1;
  while (e < text.length && isWordOrDash(text.charCodeAt(e))) e++;
  return e > 1 ? { index: 0, length: e } : null;
};

/** `\S[\s\S]*` */
const filterText: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (!isSpace(text.charCodeAt(s))) return { index: s, length: text.length - s };
  }
  return null;
};

/** A `filter-<name>` token type: the filter's text in its language. */
function languageFilter(name: string, language: string, inside: Grammar): Pattern {
  return {
    match: namedFilter(name),
    inside: {
      "filter-name": { match: filterName, alias: "variable" },
      text: { match: filterText, alias: [language, "language-" + language], inside },
    },
  };
}

export const pug: Grammar = {
  comment: { match: comment },
  "multiline-script": { match: multilineScript, inside: javascript },
  "filter-coffee": languageFilter("coffee", "coffeescript", coffeescript),
  "filter-ejs": languageFilter("ejs", "ejs", ejs),
  "filter-handlebars": languageFilter("handlebars", "handlebars", handlebars),
  "filter-less": languageFilter("less", "less", less),
  "filter-livescript": languageFilter("livescript", "livescript", livescript),
  "filter-markdown": languageFilter("markdown", "markdown", markdown),
  filter: {
    match: filter,
    inside: {
      "filter-name": { match: filterName, alias: "variable" },
      text: { match: filterText },
    },
  },
  "multiline-plain-text": { match: multilinePlainText },
  markup: { match: markupLine, inside: markup },
  doctype: { match: doctype },
  "flow-control": {
    match: flowControl,
    inside: {
      each: {
        match: each,
        inside: {
          keyword: { match: words(["each", "in"]) },
          punctuation: { match: oneOf(",") },
        },
      },
      branch: { match: branch, alias: "keyword" },
      rest: javascript,
    },
  },
  keyword: { match: keyword },
  mixin: [
    {
      match: mixinDeclaration,
      inside: {
        keyword: { match: mixinKeyword },
        function: { match: mixinFunction },
        punctuation: { match: oneOf("(),.") },
      },
    },
    {
      match: mixinUsage,
      inside: {
        name: { match: mixinName, alias: "function" },
        rest: javascript,
      },
    },
  ],
  script: { match: script, inside: javascript },
  "plain-text": { match: plainText },
  tag: {
    match: tag,
    inside: {
      attributes: [
        { match: andAttributes, inside: javascript },
        {
          match: parenAttributes,
          inside: {
            "attr-value": { match: attrValue, inside: javascript },
            "attr-name": { match: attrName },
            punctuation: { match: runOf("!=(),") },
          },
        },
      ],
      punctuation: { match: oneOf(":") },
      "attr-id": { match: prefixed(HASH) },
      "attr-class": { match: prefixed(DOT) },
    },
  },
  code: { match: code, inside: javascript },
  punctuation: { match: runOf(".-!=|") },
};

export const definition: LanguageDefinition = { prism: "pug", grammar: pug };
