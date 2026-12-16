// prism-js-templates.js's after-tokenize hook (MIT, see LICENSE-THIRD-PARTY.md): in JavaScript
// (and TypeScript, JSX, TSX), a tagged template's code (`` css`…` ``, `` html`…` ``, …) is
// tokenized with the embedded language, its `${…}` interpolations replaced by placeholders and
// put back afterwards.
import type { Grammar, Pattern } from "../core/grammar";
import { Token, type TokenStream } from "../core/token";
import { tokenize } from "../core/tokenize";
import { templateParts } from "./javascript";

/** The languages the hook works in (by the name the code is highlighted as). */
export const JS_TEMPLATE_LANGUAGES = new Set([
  "javascript",
  "js",
  "typescript",
  "ts",
  "jsx",
  "tsx",
]);

export interface HookContext {
  grammarFor(name: string): Grammar | undefined;
  tokenizeWithHooks(text: string, grammar: Grammar, language: string): TokenStream;
  javascript: Grammar;
}

function stringContent(value: string | Token | TokenStream): string {
  if (typeof value === "string") return value;
  if (Array.isArray(value)) return value.map(stringContent).join("");
  return stringContent(value.content);
}

function placeholder(counter: number, language: string): string {
  return `___${language.toUpperCase()}_${counter}___`;
}

function tokenizeInterpolationExpression(expression: string, ctx: HookContext): Token {
  const tokens = tokenize(expression, {
    "interpolation-punctuation": templateParts.interpolationPunctuation,
  });
  if (tokens.length === 3) {
    tokens.splice(
      1,
      1,
      ...ctx.tokenizeWithHooks(tokens[1] as string, ctx.javascript, "javascript"),
    );
  }
  return new Token("interpolation", tokens, undefined, expression);
}

function tokenizeEmbedded(
  code: string,
  grammar: Grammar,
  language: string,
  ctx: HookContext,
): Token {
  // 1. the interpolations, replaced by placeholders that aren't in the code already
  const interpolations = tokenize(code, {
    interpolation: { match: templateParts.interpolation } satisfies Pattern,
  });
  let counter = 0;
  const map = new Map<string, string>();
  const embeddedCode = interpolations
    .map((token) => {
      if (typeof token === "string") return token;
      let p: string;
      while (code.indexOf((p = placeholder(counter++, language))) !== -1) {
        /* noop */
      }
      map.set(p, token.content as string);
      return p;
    })
    .join("");

  // 2. the embedded code
  const embeddedTokens = ctx.tokenizeWithHooks(embeddedCode, grammar, language);

  // 3. the interpolations back, where a placeholder is still in one piece
  const placeholders = [...map.keys()];
  counter = 0;
  const walkTokens = (tokens: Array<string | Token>): void => {
    for (let i = 0; i < tokens.length; i++) {
      if (counter >= placeholders.length) return;
      const token = tokens[i]!;
      if (typeof token === "string" || typeof token.content === "string") {
        const p = placeholders[counter]!;
        const s = typeof token === "string" ? token : (token.content as string);
        const index = s.indexOf(p);
        if (index !== -1) {
          ++counter;
          const before = s.substring(0, index);
          const middle = tokenizeInterpolationExpression(map.get(p)!, ctx);
          const after = s.substring(index + p.length);
          const replacement: Array<string | Token> = [];
          if (before) replacement.push(before);
          replacement.push(middle);
          if (after) {
            const afterTokens: Array<string | Token> = [after];
            walkTokens(afterTokens);
            replacement.push(...afterTokens);
          }
          if (typeof token === "string") {
            tokens.splice(i, 1, ...replacement);
            i += replacement.length - 1;
          } else {
            token.content = replacement;
          }
        }
      } else {
        const content = token.content;
        if (Array.isArray(content)) walkTokens(content);
        else walkTokens([content]);
      }
    }
  };
  walkTokens(embeddedTokens);

  return new Token(language, embeddedTokens, `language-${language}`, code);
}

/** The hook: tokenizes every tagged template's code with its language (in place). */
export function jsTemplates(tokens: TokenStream, ctx: HookContext): void {
  const findTemplateStrings = (list: TokenStream): void => {
    for (let i = 0, l = list.length; i < l; i++) {
      const token = list[i]!;
      if (typeof token === "string") continue;
      const content = token.content;
      if (!Array.isArray(content)) continue;
      if (token.type === "template-string") {
        const embedded = content[1];
        if (
          content.length === 3 &&
          typeof embedded !== "string" &&
          embedded!.type === "embedded-code"
        ) {
          const code = stringContent(embedded!);
          const alias = embedded!.alias;
          const language = (Array.isArray(alias) ? alias[0] : alias)!;
          const grammar = ctx.grammarFor(language);
          if (!grammar) continue;
          content[1] = tokenizeEmbedded(code, grammar, language, ctx);
        }
      } else {
        findTemplateStrings(content);
      }
    }
  };
  findTemplateStrings(tokens);
}
