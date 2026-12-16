// GraphQL as Obsidian has it: prism-graphql.js, with its after-tokenize hook (aliases for a
// mutation's input variables and field). Token types in Obsidian's order.
import { at, isBoundary, isDigit, isSpace, isWord, skipSpace } from "../core/chars";
import { nextLineEnd } from "../core/textindex";
import type { Grammar, Match, Matcher } from "../core/grammar";
import { oneOf, words } from "../core/match";
import { Token, type TokenStream } from "../core/token";
import { numberRest } from "./json";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

const isLetter = (c: number) => (c >= 0x61 && c <= 0x7a) || (c >= 0x41 && c <= 0x5a);
/** `[a-z_]` (i flag) */
const isNameStart = (c: number) => isLetter(c) || c === 0x5f;

/** `\w*` at `i`: the end. */
function wordsEnd(text: string, i: number): number {
  while (i < text.length && isWord(text.charCodeAt(i))) i++;
  return i;
}

/** `"""(?:[^"]|(?!""")")*"""` at `i`: the end, or -1. */
function blockStringEnd(text: string, i: number): number {
  if (!text.startsWith('"""', i)) return -1;
  const close = text.indexOf('"""', i + 3);
  return close < 0 ? -1 : close + 3;
}

/** `"(?:\\.|[^\\"\r\n])*"` at `i`: the end, or -1. */
function stringEnd(text: string, i: number): number {
  if (!is(text, i, '"')) return -1;
  let k = i + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === 0x5c) {
      const n = at(text, k + 1);
      if (n < 0 || n === 0x0a || n === 0x0d || n === 0x2028 || n === 0x2029) break;
      k += 2;
    } else if (c === 0x22 || c === 0x0a || c === 0x0d) break;
    else k++;
  }
  return is(text, k, '"') ? k + 1 : -1;
}

/** A string (block first), then `follows(end)`: leftmost. */
function strings(follows: (text: string, end: number) => boolean): Matcher {
  return (text, from) => {
    for (let s = text.indexOf('"', from); s >= 0; s = text.indexOf('"', s + 1)) {
      const b = blockStringEnd(text, s);
      if (b >= 0 && follows(text, b)) return { index: s, length: b - s };
      const e = stringEnd(text, s);
      if (e >= 0 && follows(text, e)) return { index: s, length: e - s };
    }
    return null;
  };
}

/** `(?=\s*[a-z_])` (i flag) */
const nameFollows = (text: string, i: number) => isNameStart(at(text, skipSpace(text, i)));

/** `(^"(?:"")?)(?!\1)[\s\S]+(?=\1$)`: a description's text, inside its quotes. */
const descriptionText: Matcher = (text, from) => {
  if (from !== 0 || !is(text, 0, '"')) return null;
  for (const d of text.startsWith('"""') ? ['"""', '"'] : ['"']) {
    if (text.startsWith(d, d.length)) continue;
    const end = text.length - d.length;
    if (end > d.length && text.endsWith(d)) return { index: d.length, length: end - d.length };
  }
  return null;
};

/** `(?:\B-|\b)\d+(?:\.\d+)?(?:e[+-]?\d+)?\b` (i flag) */
const number: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (c === 0x2d) {
      // \B before a `-`: no word character before it
      if (!isWord(at(text, s - 1)) && isDigit(at(text, s + 1))) {
        const end = numberRest(text, s + 1);
        if (end >= 0) return { index: s, length: end - s };
      }
    } else if (isDigit(c) && isBoundary(text, s)) {
      const end = numberRest(text, s);
      if (end >= 0) return { index: s, length: end - s };
    }
  }
  return null;
};

/** `X[a-z_]\w*` (i flag) for a character X. */
function prefixedName(prefix: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(prefix, from); s >= 0; s = text.indexOf(prefix, s + 1)) {
      if (isNameStart(at(text, s + 1))) return { index: s, length: wordsEnd(text, s + 2) - s };
    }
    return null;
  };
}

/** `(?=\s*(?:\((?:[^()"]|"(?:\\.|[^\\"\r\n])*")*\))?:)` at `i` */
function argumentsThenColon(text: string, i: number): boolean {
  const k = skipSpace(text, i);
  if (is(text, k, "(")) {
    let p = k + 1;
    while (p < text.length) {
      const c = text.charCodeAt(p);
      if (c === 0x22) {
        const e = stringEnd(text, p);
        if (e < 0) break;
        p = e;
      } else if (c === 0x28 || c === 0x29) break;
      else p++;
    }
    if (is(text, p, ")") && is(text, p + 1, ":")) return true;
  }
  return is(text, k, ":");
}

/** A word at a `\b` start (`\b[a-z_]\w*` and the like), then `follows(end)`; whole words. */
function wordThen(
  first: (c: number) => boolean,
  rest: (text: string, s: number) => number,
): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      const c = text.charCodeAt(s);
      if (!isWord(c)) continue;
      const runEnd = wordsEnd(text, s);
      if (first(c) && isBoundary(text, s)) {
        const end = rest(text, s);
        if (end >= 0) return { index: s, length: end - s };
      }
      s = runEnd - 1;
    }
    return null;
  };
}

/** `\w+(?=\s*X)`: a run of word characters before X (any start: one tail per run). */
function wordBefore(x: string): Matcher {
  return (text, from) => {
    for (let s = from; s < text.length; s++) {
      if (!isWord(text.charCodeAt(s))) continue;
      const e = wordsEnd(text, s);
      if (is(text, skipSpace(text, e), x)) return { index: s, length: e - s };
      s = e - 1;
    }
    return null;
  };
}

const CLASS_KEYWORDS = ["enum", "implements", "interface", "on", "scalar", "type", "union"];

/** `(\b(?:enum|…|union)\s+|&\s*|:\s*|\[)[A-Z_]\w*` */
const className: Matcher = (text, from) => {
  const nameAt = (q: number): Match | null => {
    const c = at(text, q);
    return (c >= 0x41 && c <= 0x5a) || c === 0x5f
      ? { index: q, length: wordsEnd(text, q + 1) - q }
      : null;
  };
  for (let s = from; s < text.length; s++) {
    const c = text.charCodeAt(s);
    if (isLetter(c) && isBoundary(text, s)) {
      for (const kw of CLASS_KEYWORDS) {
        if (text.startsWith(kw, s) && isSpace(at(text, s + kw.length))) {
          const m = nameAt(skipSpace(text, s + kw.length));
          if (m) return m;
        }
      }
    }
    if (c === 0x26 || c === 0x3a) {
      const m = nameAt(skipSpace(text, s + 1));
      if (m) return m;
    }
    if (c === 0x5b) {
      const m = nameAt(s + 1);
      if (m) return m;
    }
  }
  return null;
};

/** `(\bWORD\s+)[a-zA-Z_]\w*` */
function afterWord(word: string): Matcher {
  return (text, from) => {
    for (let s = text.indexOf(word, from); s >= 0; s = text.indexOf(word, s + 1)) {
      if (!isBoundary(text, s) || !isSpace(at(text, s + word.length))) continue;
      const q = skipSpace(text, s + word.length);
      if (isNameStart(at(text, q))) return { index: q, length: wordsEnd(text, q + 1) - q };
    }
    return null;
  };
}

/** `(\bfragment\s+|\.{3}\s*(?!on\b))[a-zA-Z_]\w*` */
const fragment: Matcher = (text, from) => {
  const nameAt = (q: number): Match | null =>
    isNameStart(at(text, q)) ? { index: q, length: wordsEnd(text, q + 1) - q } : null;
  for (let s = from; s < text.length; s++) {
    if (text.startsWith("fragment", s) && isBoundary(text, s) && isSpace(at(text, s + 8))) {
      const m = nameAt(skipSpace(text, s + 8));
      if (m) return m;
    }
    if (text.startsWith("...", s)) {
      const q = skipSpace(text, s + 3);
      // `(?!on\b)` after the spaces (giving spaces back leaves a space, no name)
      if (!(text.startsWith("on", q) && isBoundary(text, q + 2))) {
        const m = nameAt(q);
        if (m) return m;
      }
    }
  }
  return null;
};

/** `[!=|&]|\.{3}` */
const operator: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    const c = text[s]!;
    if (c === "!" || c === "=" || c === "|" || c === "&") return { index: s, length: 1 };
    if (text.startsWith("...", s)) return { index: s, length: 3 };
  }
  return null;
};

/** `\w+` */
const property: Matcher = (text, from) => {
  for (let s = from; s < text.length; s++) {
    if (isWord(text.charCodeAt(s))) return { index: s, length: wordsEnd(text, s) - s };
  }
  return null;
};

export const graphql: Grammar = {
  // `#.*`
  comment: {
    match: (text, from) => {
      const s = text.indexOf("#", from);
      return s < 0 ? null : { index: s, length: nextLineEnd(text, s + 1) - s };
    },
  },
  description: {
    match: strings(nameFollows),
    greedy: true,
    alias: "string",
    inside: { "language-markdown": { match: descriptionText } },
  },
  string: { match: strings(() => true), greedy: true },
  number: { match: number },
  boolean: { match: words(["false", "true"]) },
  variable: { match: prefixedName("$") },
  directive: { match: prefixedName("@"), alias: "function" },
  // `\b[a-z_]\w*(?=\s*(?:\(…\))?:)` (i flag)
  "attr-name": {
    match: wordThen(isNameStart, (text, s) => {
      const e = wordsEnd(text, s);
      return argumentsThenColon(text, e) ? e : -1;
    }),
    greedy: true,
  },
  // `\b[A-Z]\w*Input\b`
  "atom-input": {
    match: wordThen(
      (c) => c >= 0x41 && c <= 0x5a,
      (text, s) => {
        const e = wordsEnd(text, s);
        return e - s >= 6 && text.startsWith("Input", e - 5) ? e : -1;
      },
    ),
    alias: "class-name",
  },
  scalar: { match: words(["Boolean", "Float", "ID", "Int", "String"]) },
  // `\b[A-Z][A-Z_\d]*\b`
  constant: {
    match: wordThen(
      (c) => c >= 0x41 && c <= 0x5a,
      (text, s) => {
        const e = wordsEnd(text, s);
        for (let k = s; k < e; k++) {
          const c = text.charCodeAt(k);
          if (!((c >= 0x41 && c <= 0x5a) || c === 0x5f || isDigit(c))) return -1;
        }
        return e;
      },
    ),
  },
  "class-name": { match: className },
  fragment: { match: fragment, alias: "function" },
  "definition-mutation": { match: afterWord("mutation"), alias: "function" },
  "definition-query": { match: afterWord("query"), alias: "function" },
  keyword: {
    match: words([
      "directive",
      "enum",
      "extend",
      "fragment",
      "implements",
      "input",
      "interface",
      "mutation",
      "on",
      "query",
      "repeatable",
      "scalar",
      "schema",
      "subscription",
      "type",
      "union",
    ]),
  },
  operator: { match: operator },
  "property-query": { match: wordBefore("(") },
  object: { match: wordBefore("{") },
  punctuation: { match: oneOf("!(){}[]:=,") },
  property: { match: property },
};

/** prism-graphql.js's after-tokenize hook (in place): aliases in mutations. */
export function graphqlHook(tokens: TokenStream): void {
  const valid = tokens.filter(
    (t): t is Token => typeof t !== "string" && t.type !== "comment" && t.type !== "scalar",
  );
  let current = 0;
  const get = (offset: number) => valid[current + offset];
  const isTypes = (types: readonly string[], offset = 0) => {
    for (let i = 0; i < types.length; i++) {
      const t = get(i + offset);
      if (!t || t.type !== types[i]) return false;
    }
    return true;
  };
  const findClosing = (open: string, close: string): number => {
    let height = 1;
    for (let i = current; i < valid.length; i++) {
      const t = valid[i]!;
      if (t.type === "punctuation" && typeof t.content === "string") {
        if (t.content === open) height++;
        else if (t.content === close && --height === 0) return i;
      }
    }
    return -1;
  };
  const addAlias = (t: Token, alias: string) => {
    let aliases = t.alias;
    if (!aliases) t.alias = aliases = [];
    else if (!Array.isArray(aliases)) t.alias = aliases = [aliases];
    aliases.push(alias);
  };
  while (current < valid.length) {
    const start = valid[current++]!;
    if (start.type !== "keyword" || start.content !== "mutation") continue;
    const inputVariables: Array<string | TokenStream> = [];
    if (isTypes(["definition-mutation", "punctuation"]) && get(1)!.content === "(") {
      current += 2;
      const definitionEnd = findClosing("(", ")");
      if (definitionEnd === -1) continue;
      for (; current < definitionEnd; current++) {
        const t = get(0)!;
        if (t.type === "variable") {
          addAlias(t, "variable-input");
          inputVariables.push(t.content);
        }
      }
      current = definitionEnd + 1;
    }
    if (isTypes(["punctuation", "property-query"]) && get(0)!.content === "{") {
      current++;
      addAlias(get(0)!, "property-mutation");
      if (inputVariables.length > 0) {
        const mutationEnd = findClosing("{", "}");
        if (mutationEnd === -1) continue;
        for (let i = current; i < mutationEnd; i++) {
          const t = valid[i]!;
          if (t.type === "variable" && inputVariables.indexOf(t.content) >= 0)
            addAlias(t, "variable-input");
        }
      }
    }
  }
}
