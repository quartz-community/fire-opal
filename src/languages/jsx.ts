// JSX and TSX as Obsidian has them (prism-jsx.js, prism-tsx.js).
//
// JSX is markup extended with a copy of JavaScript as it is in the end (js-extras, jsdoc and
// js-templates applied): markup's token types first, with JavaScript's comment in place of
// markup's, then JavaScript's other types in its order. Inside JavaScript's own patterns,
// JavaScript stays JavaScript (the copy refers to itself, not to JSX); markup's self-references
// (a doctype's internal subset) and the tag's `script` and `spread` are JSX.
//
// TSX is JSX extended with a copy of TypeScript in the same way, without `parameter` and
// `literal-property`; its tags need a non-word character before them (or `</`).
import { at, isSpace, isWord, lineEnd } from "../core/chars";
import type { Grammar, Matcher, Pattern } from "../core/grammar";
import { Token, type TokenStream } from "../core/token";
import { javascript } from "./javascript";
import { doctypeInside, markup } from "./markup";
import { typescript } from "./typescript";

function is(text: string, i: number, c: string): boolean {
  return i < text.length && text.charCodeAt(i) === c.charCodeAt(0);
}

// ------------------------------------------------------------------------------ the tag pattern

/**
 * One `<S>` at `i`: `\s|\/\/.*(?!.)|\/\*(?:[^*]|\*(?!\/))\*\/`. Its end, or -1. The block comment
 * has no quantifier: one character between `/*` and `*\/`.
 */
function spaceUnitEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c < 0) return -1;
  if (isSpace(c)) return i + 1;
  if (c !== 0x2f) return -1;
  if (is(text, i + 1, "/")) return lineEnd(text, i + 2);
  if (is(text, i + 1, "*") && i + 2 < text.length && is(text, i + 3, "*") && is(text, i + 4, "/"))
    return i + 5;
  return -1;
}

/** `<S>*` at `i`: as many as there are (a shorter run is followed by one, which nothing takes). */
function spaceEnd(text: string, i: number): number {
  let k = i;
  for (let e = spaceUnitEnd(text, k); e >= 0; e = spaceUnitEnd(text, k)) k = e;
  return k;
}

/** `<BRACES>` at `i`: `\{(?:\{(?:\{[^{}]*\}|[^{}])*\}|[^{}])*\}`, three levels. The end, or -1. */
function bracesEnd(text: string, i: number, depth = 3): number {
  if (!is(text, i, "{")) return -1;
  let k = i + 1;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x7d) return k + 1;
    if (c === 0x7b) {
      if (depth === 1) return -1;
      const e = bracesEnd(text, k, depth - 1);
      if (e < 0) return -1;
      k = e;
    } else k++;
  }
}

/** `<SPREAD>` at `i`: `\{<S>*\.{3}(?:[^{}]|<BRACES>)*\}`. The end, or -1. */
function spreadEnd(text: string, i: number): number {
  if (!is(text, i, "{")) return -1;
  const d = spaceEnd(text, i + 1);
  if (!text.startsWith("...", d)) return -1;
  let k = d + 3;
  for (;;) {
    const c = at(text, k);
    if (c < 0) return -1;
    if (c === 0x7d) return k + 1;
    if (c === 0x7b) {
      const e = bracesEnd(text, k);
      if (e < 0) return -1;
      k = e;
    } else k++;
  }
}

/** `"(?:\\[\s\S]|[^\\"])*"` (or with `'`) at `i`: the first unescaped closing quote. */
function escapedQuotedEnd(text: string, i: number): number {
  const q = text.charCodeAt(i);
  let k = i + 1;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (c === 0x5c) k += 2;
    else if (c === q) return k + 1;
    else k++;
  }
  return -1;
}

/** `[\w.:$-]` */
const isAttrNameChar = (c: number) =>
  isWord(c) || c === 0x2e || c === 0x3a || c === 0x24 || c === 0x2d;

/** `[^\s{'"/>=]` */
const isUnquotedChar = (c: number) =>
  !isSpace(c) && c !== 0x7b && c !== 0x27 && c !== 0x22 && c !== 0x2f && c !== 0x3e && c !== 0x3d;

/**
 * An attribute or a spread at `i`: `[\w.:$-]+(?:=(?:"…"|'…'|[^\s{'"/>=]+|<BRACES>))?|<SPREAD>`.
 * The end, or -1. The name is as long as it can be, and a `=` after it has to start a value: a
 * shorter name, or none, is followed by a character nothing after an attribute accepts.
 */
function attributeEnd(text: string, i: number): number {
  const c = at(text, i);
  if (c === 0x7b) return spreadEnd(text, i);
  if (c < 0 || !isAttrNameChar(c)) return -1;
  let n = i + 1;
  while (n < text.length && isAttrNameChar(text.charCodeAt(n))) n++;
  if (!is(text, n, "=")) return n;
  const v = n + 1;
  const d = at(text, v);
  if (d === 0x22 || d === 0x27) {
    const e = escapedQuotedEnd(text, v);
    return e >= 0 ? e : n;
  }
  if (d === 0x7b) {
    const e = bracesEnd(text, v);
    return e >= 0 ? e : n;
  }
  let e = v;
  while (e < text.length && isUnquotedChar(text.charCodeAt(e))) e++;
  return e > v ? e : n;
}

/** `<S>*\/?>` at `i`: the end, or -1. */
function closeEnd(text: string, i: number): number {
  const k = spaceEnd(text, i);
  if (is(text, k, ">")) return k + 1;
  return is(text, k, "/") && is(text, k + 1, ">") ? k + 2 : -1;
}

/**
 * The tag at `s`: `<\/?(?:[\w.:-]+(?:<S>+(?:ATTRIBUTE|<SPREAD>))*<S>*\/?)?>`. The end, or -1.
 *
 * Each step is unique: names and values are as long as they can be, and `<S>+` takes every space
 * and comment before an attribute (the character after a shorter run starts another one, which no
 * attribute does). The regex takes attributes while it can, then backs off them one at a time
 * until the rest closes the tag; but after all the spaces before an attribute comes the
 * attribute, not `>` or `/>`, so only the last one can be followed by the close.
 */
function tagEnd(text: string, s: number): number {
  let k = s + 1;
  if (is(text, k, "/")) k++;
  if (is(text, k, ">")) return k + 1;
  const nameStart = k;
  while (k < text.length) {
    const c = text.charCodeAt(k);
    if (isWord(c) || c === 0x2e || c === 0x3a || c === 0x2d) k++;
    else break;
  }
  if (k === nameStart) return -1;
  for (;;) {
    const a = spaceEnd(text, k);
    if (a === k) break;
    const e = attributeEnd(text, a);
    if (e < 0) break;
    k = e;
  }
  return closeEnd(text, k);
}

const jsxTag: Matcher = (text, from) => {
  for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
    const end = tagEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

/**
 * TSX: `(^|[^\w$]|(?=<\/))TAG`. A tag after a word character (a generic: `Array<T>`) only when
 * it closes one.
 */
const tsxTag: Matcher = (text, from) => {
  for (let s = text.indexOf("<", from); s >= 0; s = text.indexOf("<", s + 1)) {
    const allowed =
      s === 0
        ? from === 0
        : (s - 1 >= from && !isWord(text.charCodeAt(s - 1)) && text.charCodeAt(s - 1) !== 0x24) ||
          is(text, s + 1, "/");
    if (!allowed) continue;
    const end = tagEnd(text, s);
    if (end >= 0) return { index: s, length: end - s };
  }
  return null;
};

// ---------------------------------------------------------------------------------- the grammars

type MarkupTagInside = {
  tag: Pattern & { inside: Grammar };
  "special-attr": Pattern[];
  "attr-value": Pattern & { inside: Grammar };
  punctuation: Pattern;
  "attr-name": Pattern;
};
const markupTag = markup.tag as Pattern & { inside: MarkupTagInside };

/** `^[A-Z]\w*(?:\.[A-Z]\w*)*$`: a component's name, the whole of what's left of the tag name. */
const componentName: Matcher = (text, from) => {
  if (from !== 0 || text.length === 0) return null;
  let k = 0;
  for (;;) {
    const c = at(text, k);
    if (c < 0x41 || c > 0x5a) return null;
    k++;
    while (k < text.length && isWord(text.charCodeAt(k))) k++;
    if (k === text.length) return { index: 0, length: k };
    if (!is(text, k, ".")) return null;
    k++;
  }
};

/** JSX's tag: markup's, with JavaScript inside `{…}`, spreads, comments and component names. */
function tagInside(self: Grammar): Grammar {
  const inner = markupTag.inside;
  return {
    tag: {
      // `^<\/?[^\s>\/]*`
      match: (text, from) => {
        if (from !== 0 || !is(text, 0, "<")) return null;
        let k = is(text, 1, "/") ? 2 : 1;
        while (k < text.length) {
          const c = text.charCodeAt(k);
          if (isSpace(c) || c === 0x3e || c === 0x2f) break;
          k++;
        }
        return { index: 0, length: k };
      },
      inside: { ...inner.tag.inside, "class-name": { match: componentName } },
    },
    script: {
      // `=<BRACES>`
      match: (text, from) => {
        for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
          const e = bracesEnd(text, s + 1);
          if (e >= 0) return { index: s, length: e - s };
        }
        return null;
      },
      alias: "language-javascript",
      inside: {
        // `^=(?=\{)`
        "script-punctuation": {
          match: (text, from) =>
            from === 0 && is(text, 0, "=") && is(text, 1, "{") ? { index: 0, length: 1 } : null,
          alias: "punctuation",
        },
        rest: self,
      },
    },
    "special-attr": inner["special-attr"],
    "attr-value": {
      // `=(?!\{)(?:"(?:\\[\s\S]|[^\\"])*"|'(?:\\[\s\S]|[^\\'])*'|[^\s'">]+)`
      match: (text, from) => {
        for (let s = text.indexOf("=", from); s >= 0; s = text.indexOf("=", s + 1)) {
          const v = s + 1;
          const c = at(text, v);
          if (c < 0 || c === 0x7b) continue;
          if (c === 0x22 || c === 0x27) {
            const e = escapedQuotedEnd(text, v);
            if (e >= 0) return { index: s, length: e - s };
            continue;
          }
          let e = v;
          while (e < text.length) {
            const d = text.charCodeAt(e);
            if (isSpace(d) || d === 0x27 || d === 0x22 || d === 0x3e) break;
            e++;
          }
          if (e > v) return { index: s, length: e - s };
        }
        return null;
      },
      inside: inner["attr-value"].inside,
    },
    punctuation: inner.punctuation,
    spread: {
      match: (text, from) => {
        for (let s = text.indexOf("{", from); s >= 0; s = text.indexOf("{", s + 1)) {
          const e = spreadEnd(text, s);
          if (e >= 0) return { index: s, length: e - s };
        }
        return null;
      },
      inside: self,
    },
    "attr-name": inner["attr-name"],
    comment: javascript.comment,
  };
}

function createJsx(tsx: boolean): Grammar {
  const grammar: Grammar = {
    comment: javascript.comment,
    prolog: markup.prolog,
    doctype: { ...(markup.doctype as Pattern) },
    style: markup.style,
    script: markup.script,
    cdata: markup.cdata,
    tag: undefined,
    entity: markup.entity,
  };
  (grammar.doctype as Pattern).inside = doctypeInside(grammar);
  grammar.tag = { match: tsx ? tsxTag : jsxTag, greedy: true, inside: tagInside(grammar) };
  for (const [type, patterns] of Object.entries(javascript)) {
    if (!(type in grammar)) grammar[type] = patterns;
  }
  if (tsx) {
    for (const [type, patterns] of Object.entries(typescript)) grammar[type] = patterns;
    delete grammar.parameter;
    delete grammar["literal-property"];
  }
  return grammar;
}

export const jsx = createJsx(false);
export const tsx = createJsx(true);

// ------------------------------------------------------------------------------------- the hook

function stringify(token: string | Token | undefined): string {
  if (!token) return "";
  if (typeof token === "string") return token;
  if (typeof token.content === "string") return token.content;
  return token.content.map(stringify).join("");
}

/**
 * prism-jsx.js's after-tokenize hook (jsx and tsx): text between an opening tag and its closing
 * tag, outside `{…}`, is plain text: the tokens found there become one `plain-text` token with the
 * text around them.
 *
 * Prism splices the array for every merge (quadratic in the tokens after a tag that never
 * closes); this builds it in one pass. Prism merges a converted token with the next item only
 * when that is a string, which its walk would convert next anyway (strings don't change the
 * state), and with the previous one when that is a string or plain text: so each converted token
 * merges into the output's last item. The content of a converted token is dropped, so it isn't
 * walked.
 */
export function jsxHook(tokens: TokenStream): void {
  const out = walk(tokens);
  tokens.length = 0;
  for (const t of out) tokens.push(t);
}

function walk(tokens: TokenStream): TokenStream {
  const out: TokenStream = [];
  const opened: Array<{ tagName: string; openedBraces: number }> = [];
  for (const token of tokens) {
    let notTagNorBrace = false;
    if (typeof token !== "string") {
      const first = Array.isArray(token.content) ? token.content[0] : undefined;
      const top = opened[opened.length - 1];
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
      } else if (top && token.type === "punctuation" && token.content === "{") {
        top.openedBraces++;
      } else if (
        top &&
        top.openedBraces > 0 &&
        token.type === "punctuation" &&
        token.content === "}"
      ) {
        top.openedBraces--;
      } else {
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
      out.push(new Token("plain-text", plain, undefined, plain));
      continue;
    }
    if (typeof token !== "string" && typeof token.content !== "string") {
      token.content = walk(token.content);
    }
    out.push(token);
  }
  return out;
}
