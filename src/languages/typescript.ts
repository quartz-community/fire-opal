// TypeScript as Obsidian has it: prism-typescript.js extends JavaScript as it is when it loads:
// before js-extras, jsdoc and js-templates change JavaScript (so no method, imports, tagged
// templates, …; doc comments are javadoclike's). It deletes `parameter` and `literal-property`,
// adds class names with generics, builtins, decorators, generic functions and its keywords.
// `typeInside` (class names, generic arguments) is TypeScript as it is before decorators and
// generic functions are added, without class names.
import {
  at,
  isBoundary,
  isIdPart,
  isIdPartLoose,
  isIdStart,
  isLineStart,
  isLineTerminator,
  isSpace,
  isWord,
  skipSpace,
} from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { identEnd, jsMatchers as js } from "./javascript";
import { tagKeyword, TS_KEYWORDS } from "./jsdoc";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/** `<(?:[^<>]|<(?:[^<>]|<[^<>]*>)*>)*>` at `i`: type arguments, three levels deep. The end, or -1. */
export function angleEnd(text: string, i: number, depth = 3): number {
  if (!is(text, i, "<")) return -1;
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x3e) return k + 1;
    if (c === 0x3c) {
      if (depth === 1) return -1;
      const e = angleEnd(text, k, depth - 1);
      if (e < 0) return -1;
      k = e;
    } else k++;
  }
}

const PARAM_MARKERS = ["///", "*", "/**"];
const PARAM_TAGS = ["arg", "arguments", "param"];

/**
 * javadoclike's `parameter`: `(^[\t ]*(?:\/{3}|\*|\/\*\*)\s*@(?:arg|arguments|param)\s+)\w+` (m).
 * Only line starts can begin a match: the loop jumps from one to the next (a doc comment that
 * runs to the end of the text is tokenized again at each step of a rematch cascade).
 */
export const javadocParameter: Matcher = (text, from) => {
  const n = text.length;
  for (let s = from; s <= n; s++) {
    if (!isLineStart(text, s)) {
      while (s < n && !isLineTerminator(text.charCodeAt(s))) s++;
      if (s >= n) return null;
      continue; // s + 1 is a line start
    }
    let k = s;
    while (k < n && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k++;
    for (const marker of PARAM_MARKERS) {
      if (!text.startsWith(marker, k)) continue;
      const at_ = skipSpace(text, k + marker.length);
      if (!is(text, at_, "@")) continue;
      for (const tag of PARAM_TAGS) {
        if (!text.startsWith(tag, at_ + 1)) continue;
        const e = at_ + 1 + tag.length;
        if (!isSpace(at(text, e))) continue;
        const q = skipSpace(text, e);
        let w = q;
        while (w < n && isWord(text.charCodeAt(w))) w++;
        if (w > q) return { index: q, length: w - q };
      }
    }
  }
  return null;
};

/** javadoclike (as TypeScript's doc comments have it, and as a language of its own). */
export const javadoclike: Grammar = {
  parameter: { match: javadocParameter },
  keyword: { match: tagKeyword },
  punctuation: { match: oneOf("{}") },
};

const CLASS_KEYWORDS = ["class", "extends", "implements", "instanceof", "interface", "new", "type"];

/**
 * `(\b(?:class|…|type)\s+)(?!keyof\b)IDENT(?:\s*<…>)?`: a class name after its keyword, with
 * its type arguments.
 */
const className: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (!isWord(c)) continue;
    // a word start (`\b`): the keywords start with c, e, i, n or t
    if (
      (c === 0x63 || c === 0x65 || c === 0x69 || c === 0x6e || c === 0x74) &&
      isBoundary(text, s)
    ) {
      for (const kw of CLASS_KEYWORDS) {
        if (!text.startsWith(kw, s) || !isSpace(at(text, s + kw.length))) continue;
        const q = skipSpace(text, s + kw.length);
        if (text.startsWith("keyof", q) && !isWord(at(text, q + 5))) break;
        const e = identEnd(text, q);
        if (e < 0) break;
        const g = angleEnd(text, skipSpace(text, e));
        return { index: q, length: (g >= 0 ? g : e) - q };
      }
    }
    // no word starts inside a word
    while (s + 1 < text.length && isWord(text.charCodeAt(s + 1))) s++;
  }
  return null;
};

/** `@[$\w\xA0-￿]+` */
const decorator: Matcher = (text, from) => {
  for (let s = text.indexOf("@", from); s >= 0; s = text.indexOf("@", s + 1)) {
    let e = s + 1;
    while (e < text.length && isIdPartLoose(text.charCodeAt(e))) e++;
    if (e > s + 1) return { index: s, length: e - s };
  }
  return null;
};

/**
 * `#?IDENT\s*<…>(?=\s*\()`: a function called with type arguments.
 *
 * At each `<`: the name before it (and spaces). The leftmost start in that name is its first
 * character that can start one (not a digit), or a `#` before it; every start in the name has
 * the same tail. Only spaces lie between a name and its `<`, so `<`s in order give the starts in
 * order.
 */
const genericFunction: Matcher = (text, from) => {
  for (let g = text.indexOf("<", from); g >= 0; g = text.indexOf("<", g + 1)) {
    let p = g - 1;
    while (p >= from && isSpace(text.charCodeAt(p))) p--;
    if (p < from || !isIdPart(text.charCodeAt(p))) continue;
    let r = p;
    while (r > from && isIdPart(text.charCodeAt(r - 1))) r--;
    let start = r;
    while (start <= p && !isIdStart(text.charCodeAt(start))) start++;
    if (start > p) continue;
    if (start === r && r - 1 >= from && text.charCodeAt(r - 1) === 0x23) start = r - 1;
    const end = angleEnd(text, g);
    if (end >= 0 && is(text, skipSpace(text, end), "("))
      return { index: start, length: end - start };
  }
  return null;
};

function createTypeScript(withExtras: boolean): Grammar {
  const grammar: Grammar = {};
  const interpolationGrammar: Grammar = {
    "interpolation-punctuation": { match: js.interpolationPunctuation, alias: "punctuation" },
    rest: grammar,
  };
  Object.assign(grammar, {
    "doc-comment": { match: js.docComment, alias: "comment", inside: { rest: javadoclike } },
    comment: [
      { match: js.blockComment, greedy: true },
      { match: js.lineComment, greedy: true },
    ],
    hashbang: { match: js.hashbang, greedy: true, alias: "comment" },
    "template-string": {
      match: js.template,
      greedy: true,
      inside: {
        "template-punctuation": { match: js.templatePunctuation, alias: "string" },
        interpolation: { match: js.interpolation, inside: interpolationGrammar },
        string: { match: js.everything },
      },
    },
    "string-property": { match: js.stringProperty, greedy: true, alias: "property" },
    string: { match: js.string, greedy: true },
    ...(withExtras ? { "class-name": undefined } : {}),
    regex: {
      match: js.regex,
      greedy: true,
      inside: {
        "regex-source": { match: js.regexSource, alias: "language-regex" },
        "regex-delimiter": { match: js.regexDelimiter },
        "regex-flags": { match: js.regexFlags },
      },
    },
    "function-variable": { match: js.functionVariable, alias: "function" },
    constant: { match: js.constant },
    keyword: [{ match: js.catchAfterBrace }, { match: js.keyword }, ...TS_KEYWORDS],
    boolean: { match: words(["false", "true"]) },
    ...(withExtras ? { decorator: undefined, "generic-function": undefined } : {}),
    function: { match: js.called },
    number: { match: js.number },
    operator: { match: js.operator },
    punctuation: { match: oneOf("{}[];(),.:") },
    builtin: {
      match: words([
        "Array",
        "Function",
        "Promise",
        "any",
        "boolean",
        "console",
        "never",
        "number",
        "string",
        "symbol",
        "unknown",
      ]),
    },
  } satisfies Grammar);
  return grammar;
}

/** TypeScript before decorators and generic functions, without class names. */
const typeInside = createTypeScript(false);

export const typescript = createTypeScript(true);
Object.assign(typescript, {
  "class-name": { match: className, greedy: true, inside: typeInside } satisfies Pattern,
  decorator: {
    match: decorator,
    inside: {
      // `^@`
      at: {
        match: (text, from) => (from === 0 && is(text, 0, "@") ? { index: 0, length: 1 } : null),
        alias: "operator",
      },
      // `^[\s\S]+`
      function: {
        match: (text, from) =>
          from === 0 && text.length > 0 ? { index: 0, length: text.length } : null,
      },
    },
  } satisfies Pattern,
  "generic-function": {
    match: genericFunction,
    greedy: true,
    inside: {
      // `^#?IDENT`
      function: {
        match: (text, from) => {
          if (from !== 0) return null;
          const e = identEnd(text, 0, true);
          return e < 0 ? null : { index: 0, length: e };
        },
      },
      // `<[\s\S]+`
      generic: {
        match: (text, from) => {
          const s = text.indexOf("<", from);
          // at least one character after the `<` (a `<` at the end has no later one either)
          return s < 0 || s + 1 >= text.length ? null : { index: s, length: text.length - s };
        },
        alias: "class-name",
        inside: typeInside,
      },
    },
  } satisfies Pattern,
});
