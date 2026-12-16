// JavaScript (and TypeScript) in one pass, stage 1: comments, strings and template strings. Prism tries these six
// token types first (doc-comment, comment, hashbang, template-string, string-property, string);
// this lexer produces the tokens they leave in one left-to-right pass, and the pattern engine
// continues from the seventh type (class-name) on. Every one of the six but doc-comment is
// greedy, so the match that starts first wins (it swallows tokens of earlier types it overlaps,
// and nothing starts inside a token); at the same position the earlier type wins.
import { at, isLineTerminator, lineEnd, skipSpace } from "../core/chars";
import type { Grammar, Pattern } from "../core/grammar";
import { Token, type TokenStream } from "../core/token";
import { enterTokenize, leaveTokenize } from "../core/textindex";
import { tokenize, tokenizeFrom } from "../core/tokenize";
import { javascript, quotedEnd, templateEnd } from "../languages/javascript";
import { typescript } from "../languages/typescript";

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

const inside = (grammar: Grammar, type: string, j = 0): Grammar =>
  ((Array.isArray(grammar[type]) ? (grammar[type] as Pattern[])[j] : grammar[type]) as Pattern)
    .inside!;

/**
 * A grammar whose first six token types are JavaScript's (the same regexes): its inside
 * grammars for doc comments and plain template strings, and whether templates can be tagged
 * (JavaScript's js-templates patterns before the plain one).
 */
interface Stage1Grammar {
  grammar: Grammar;
  docInside: Grammar;
  templateInside: Grammar;
  tagged: boolean;
}

const JS: Stage1Grammar = {
  grammar: javascript,
  docInside: inside(javascript, "doc-comment"),
  templateInside: inside(javascript, "template-string", 5),
  tagged: true,
};

/** TypeScript: JavaScript before js-extras, jsdoc and js-templates (one template pattern). */
const TS: Stage1Grammar = {
  grammar: typescript,
  docInside: inside(typescript, "doc-comment"),
  templateInside: inside(typescript, "template-string"),
  tagged: false,
};

/**
 * The tokens Prism's first six JavaScript token types leave in `text`, or null where this lexer
 * gives up (a template that may be tagged).
 */
export function lexJsStage1(text: string, language: Stage1Grammar = JS): TokenStream | null {
  if (language.tagged && text.includes("`") && TAGS.some((t) => text.includes(t))) return null;
  const { docInside, templateInside } = language;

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
  return hybrid(text, JS);
}

/** TypeScript tokens, the same way. */
export function lexTsStage1(text: string): TokenStream | null {
  return lexJsStage1(text, TS);
}

export function tokenizeTs(text: string): TokenStream {
  return hybrid(text, TS);
}

/**
 * Stage 1, then the engine from the seventh type on, in one tokenize: the text's index (the
 * lexer's memoized scans) exists only inside one, and would otherwise be off while lexing.
 */
function hybrid(text: string, language: Stage1Grammar): TokenStream {
  enterTokenize();
  try {
    const stream = lexJsStage1(text, language);
    return stream
      ? tokenizeFrom(text, language.grammar, stream, STAGE1_TYPES)
      : tokenize(text, language.grammar);
  } finally {
    leaveTokenize();
  }
}
