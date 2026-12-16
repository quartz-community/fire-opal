// JavaScript in one pass, stage 1: comments, strings and template strings. Prism tries these six
// token types first (doc-comment, comment, hashbang, template-string, string-property, string);
// this lexer produces the tokens they leave in one left-to-right pass, and the pattern engine
// continues from the seventh type (class-name) on. Every one of the six but doc-comment is
// greedy, so the match that starts first wins (it swallows tokens of earlier types it overlaps,
// and nothing starts inside a token); at the same position the earlier type wins.
import { at, isLineTerminator, lineEnd, skipSpace } from "../core/chars";
import type { Grammar, Pattern } from "../core/grammar";
import { Token, type TokenStream } from "../core/token";
import { tokenize, tokenizeFrom } from "../core/tokenize";
import { javascript, quotedEnd, templateEnd } from "../languages/javascript";

const BACKSLASH = 0x5c;

/** The token types this stage produces (the first six of the grammar). */
export const STAGE1_TYPES = 6;

/** Words that can tag a template (js-templates): a text with one and a backtick gives up. */
const TAGS = [
  "styled",
  "css",
  "createGlobalStyle",
  "keyframes",
  "html",
  "innerHTML",
  "outerHTML",
  "svg",
  "gql",
  "graphql",
  "sql",
];

const inside = (type: string, j = 0): Grammar =>
  (
    (Array.isArray(javascript[type])
      ? (javascript[type] as Pattern[])[j]
      : javascript[type]) as Pattern
  ).inside!;

/**
 * The tokens Prism's first six JavaScript token types leave in `text`, or null where this lexer
 * gives up (a template that may be tagged).
 */
export function lexJsStage1(text: string): TokenStream | null {
  if (text.includes("`") && TAGS.some((t) => text.includes(t))) return null;
  const docInside = inside("doc-comment");
  const templateInside = inside("template-string", 5);

  const out: TokenStream = [];
  let plainFrom = 0;
  const emit = (start: number, end: number, token: (s: string) => Token) => {
    if (start > plainFrom) out.push(text.slice(plainFrom, start));
    out.push(token(text.slice(start, end)));
    plainFrom = end;
  };

  for (let x = 0; x < text.length;) {
    const c = text.charCodeAt(x);
    const prev = at(text, x - 1);
    if (c === 0x2f && prev !== BACKSLASH) {
      const n = at(text, x + 1);
      // a comment right after a token: Prism's comment patterns consume the character before
      // `//` or `/*` and search from the start of the text the earlier passes left, so whether
      // one starts here depends on which tokens existed during that pass. Give up.
      if ((n === 0x2f || n === 0x2a) && x > 0 && x === plainFrom && out.length > 0) return null;
      // doc-comment: `/**` and a character other than `/`, to `*/` or the end
      if (
        n === 0x2a &&
        at(text, x + 2) === 0x2a &&
        x + 3 < text.length &&
        at(text, x + 3) !== 0x2f
      ) {
        const close = text.indexOf("*/", x + 4);
        const end = close < 0 ? text.length : close + 2;
        emit(x, end, (s) => new Token("doc-comment", tokenize(s, docInside), "comment", s));
        x = end;
        continue;
      }
      if (n === 0x2a) {
        const close = text.indexOf("*/", x + 2);
        const end = close < 0 ? text.length : close + 2;
        emit(x, end, (s) => new Token("comment", s, undefined, s));
        x = end;
        continue;
      }
      if (n === 0x2f && prev !== 0x3a) {
        const end = lineEnd(text, x + 2);
        emit(x, end, (s) => new Token("comment", s, undefined, s));
        x = end;
        continue;
      }
    } else if (c === 0x23 && x === 0 && at(text, 1) === 0x21) {
      const end = lineEnd(text, 2);
      emit(0, end, (s) => new Token("hashbang", s, "comment", s));
      x = end;
      continue;
    } else if (c === 0x60) {
      const end = templateEnd(text, x);
      if (end >= 0) {
        emit(
          x,
          end,
          (s) => new Token("template-string", tokenize(s, templateInside), undefined, s),
        );
        x = end;
        continue;
      }
    } else if (c === 0x22 || c === 0x27) {
      const end = quotedEnd(text, x);
      if (end >= 0) {
        // string-property: after the start of a line, `,` or `{` and spaces or tabs, and before `:`
        let k = x - 1;
        while (k >= 0 && (text.charCodeAt(k) === 0x20 || text.charCodeAt(k) === 0x09)) k--;
        const before = at(text, k);
        const property =
          (k < 0 || isLineTerminator(before) || before === 0x2c || before === 0x7b) &&
          at(text, skipSpace(text, end)) === 0x3a;
        emit(x, end, (s) =>
          property
            ? new Token("string-property", s, "property", s)
            : new Token("string", s, undefined, s),
        );
        x = end;
        continue;
      }
    }
    x++;
  }
  if (plainFrom < text.length) out.push(text.slice(plainFrom));
  if (out.length === 0) out.push("");
  return out;
}

/** JavaScript tokens: stage 1 in one pass, the engine for the rest (or all of it, if it gives up). */
export function tokenizeJs(text: string): TokenStream {
  const stream = lexJsStage1(text);
  return stream ? tokenizeFrom(text, javascript, stream, STAGE1_TYPES) : tokenize(text, javascript);
}
