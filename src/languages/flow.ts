// Flow as Obsidian has it: prism-flow.js extends JavaScript as it is when it loads (before
// js-extras, jsdoc and js-templates change JavaScript: no doc comments, method, imports, known
// class names, tagged templates). It adds `type` (built-in types, aliased class-name) before
// `keyword`, replaces `function-variable`'s pattern (case-insensitive, `(…): T =>` arrows, no
// `async`, no `:`), deletes `parameter`, adds `flow-punctuation` (`{|`, `|}`) before `operator`
// and puts two keyword patterns of its own (`declare`, `$Diff`, …) first. Prism's `extend`
// clones JavaScript's self-reference: interpolations are tokenized with Flow itself.
import { at, isIdPart, isIdStart, isWord, skipSpace } from "../core/chars";
import type { Grammar, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import type { LanguageDefinition } from "./definition";
import { identEnd, jsMatchers as js } from "./javascript";

const DOLLAR = 0x24;

/** Whether `text[i]` is `c` (a one-character string). */
function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

/**
 * The lookbehind `(^|[^$]\b)` before a word, or `(^|[^$]\B)` before a `$`: at `i`, the start of
 * the text, or a character at `from` or later that is neither `$` nor a word character (`\b`
 * before a word character, `\B` before `$`, both need a non-word character there).
 */
function lookbehindHolds(text: string, from: number, i: number): boolean {
  if (i === 0) return true;
  if (i - 1 < from) return false;
  const c = text.charCodeAt(i - 1);
  return c !== DOLLAR && !isWord(c);
}

/** `\b(?!\$)` after a word: the end of the text, or a character that is no word and no `$`. */
function endHolds(text: string, e: number): boolean {
  const c = at(text, e);
  return c !== DOLLAR && !(c >= 0 && isWord(c));
}

/** `(^|[^$]\b)(?:Class|declare|opaque|type)\b(?!\$)` */
const declarationKeyword: Matcher = (() => {
  const find = words(["Class", "declare", "opaque", "type"]);
  return (text, from) => {
    for (let m = find(text, from); m; m = find(text, m.index + 1)) {
      // `words` gives `\b` on both sides
      if (lookbehindHolds(text, from, m.index) && endHolds(text, m.index + m.length)) return m;
    }
    return null;
  };
})();

const UTILITY_NAMES = [
  "Diff",
  "Enum",
  "Exact",
  "Keys",
  "ObjMap",
  "PropertyType",
  "Record",
  "Shape",
  "Subtype",
  "Supertype",
  "await",
];

/** `(^|[^$]\B)\$(?:Diff|Enum|…|await)\b(?!\$)` */
const utilityKeyword: Matcher = (text, from) => {
  for (let s = text.indexOf("$", from); s >= 0; s = text.indexOf("$", s + 1)) {
    if (!lookbehindHolds(text, from, s)) continue;
    for (const name of UTILITY_NAMES) {
      // no name is a prefix of another one
      if (text.startsWith(name, s + 1)) {
        if (endHolds(text, s + 1 + name.length)) return { index: s, length: name.length + 1 };
        break;
      }
    }
  }
  return null;
};

/** `function` at `i`, ASCII case folded (the `i` flag without `u`), then `\b`. */
function functionWordAt(text: string, i: number): boolean {
  if (i + 8 > text.length) return false;
  const word = "function";
  for (let k = 0; k < 8; k++) {
    // a letter's code unit with 0x20 set is its lower case; no other character folds onto one
    const c = text.charCodeAt(i + k);
    const lower = c >= 0x41 && c <= 0x5a ? c | 0x20 : c;
    if (lower !== word.charCodeAt(k)) return false;
  }
  return !isWord(at(text, i + 8));
}

/** `\s*=>` at `i`. */
function arrowAfter(text: string, i: number): boolean {
  return text.startsWith("=>", skipSpace(text, i));
}

/**
 * `(?=\s*=\s*(?:function\b|(?:\([^()]*\)(?:\s*:\s*\w+)?|IDENT)\s*=>))` (`i` flag) at `i`. No
 * quantifier can give back usefully: every alternative starts with a character `\s` doesn't take,
 * a shorter `\w+` or name leaves a word character before `\s*=>`, and without the `: T` group the
 * `:` stands where `=>` would have to be.
 */
function functionValueAfter(text: string, i: number): boolean {
  let k = skipSpace(text, i);
  if (!is(text, k, "=")) return false;
  k = skipSpace(text, k + 1);
  if (functionWordAt(text, k)) return true;
  if (is(text, k, "(")) {
    let m = k + 1;
    while (m < text.length && text.charCodeAt(m) !== 0x28 && text.charCodeAt(m) !== 0x29) m++;
    if (!is(text, m, ")")) return false;
    m++;
    const colon = skipSpace(text, m);
    if (is(text, colon, ":")) {
      const w = skipSpace(text, colon + 1);
      let e = w;
      while (e < text.length && isWord(text.charCodeAt(e))) e++;
      return e > w && arrowAfter(text, e);
    }
    return arrowAfter(text, m);
  }
  const e = identEnd(text, k);
  return e >= 0 && arrowAfter(text, e);
}

/**
 * `(?!\s)[_$a-z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*(?=…)` with the `i` flag (ASCII letters of
 * both cases). The leftmost start in a run of name characters is its first character that can
 * start a name; every start in the run has the same end and the same lookahead, so a failed run
 * is skipped whole.
 */
const functionVariable: Matcher = (text, from) => {
  for (let i = from; i < text.length;) {
    if (!isIdStart(text.charCodeAt(i))) {
      i++;
      continue;
    }
    let e = i + 1;
    while (e < text.length && isIdPart(text.charCodeAt(e))) e++;
    if (functionValueAfter(text, e)) return { index: i, length: e - i };
    i = e;
  }
  return null;
};

/** `\{\||\|\}` */
const flowPunctuation: Matcher = (text, from) => {
  for (let s = text.indexOf("|", from); s >= 0; s = text.indexOf("|", s + 1)) {
    if (s - 1 >= from && text.charCodeAt(s - 1) === 0x7b) return { index: s - 1, length: 2 };
    if (is(text, s + 1, "}")) return { index: s, length: 2 };
  }
  return null;
};

export const flow: Grammar = {};

const interpolationGrammar: Grammar = {
  "interpolation-punctuation": { match: js.interpolationPunctuation, alias: "punctuation" },
  rest: flow,
};

Object.assign(flow, {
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
  "class-name": [
    { match: js.classNameAfterKeyword, inside: { punctuation: { match: oneOf(".\\") } } },
    { match: js.classNameBeforePrototype },
  ],
  regex: {
    match: js.regex,
    greedy: true,
    inside: {
      // Obsidian loads `regex` after `javascript`: the source has no `inside`
      "regex-source": { match: js.regexSource, alias: "language-regex" },
      "regex-delimiter": { match: js.regexDelimiter },
      "regex-flags": { match: js.regexFlags },
    },
  },
  "function-variable": { match: functionVariable, alias: "function" },
  constant: { match: js.constant },
  // an array of one pattern, as in prism-flow.js
  type: [
    {
      match: words([
        "Boolean",
        "boolean",
        "Function",
        "Number",
        "number",
        "String",
        "string",
        "Symbol",
        "symbol",
        "any",
        "mixed",
        "null",
        "void",
      ]),
      alias: "class-name",
    },
  ],
  keyword: [
    { match: declarationKeyword },
    { match: utilityKeyword },
    { match: js.catchAfterBrace },
    { match: js.keyword },
  ],
  boolean: { match: words(["false", "true"]) },
  function: { match: js.called },
  number: { match: js.number },
  "literal-property": { match: js.literalProperty, alias: "property" },
  "flow-punctuation": { match: flowPunctuation, alias: "punctuation" },
  operator: { match: js.operator },
  punctuation: { match: oneOf("{}[];(),.:") },
} satisfies Grammar);

export const definition: LanguageDefinition = { prism: "flow", grammar: flow };
