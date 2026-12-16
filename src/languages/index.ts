import type { Grammar } from "../core/grammar";
import type { TokenStream } from "../core/token";
import { tokenize } from "../core/tokenize";
import { tokenizeJs, tokenizeTs } from "../fast/javascript";
import { JS_TEMPLATE_LANGUAGES, jsTemplates } from "./js-templates";
import { css } from "./css";
import { javascript, jsdoc } from "./javascript";
import { graphql, graphqlHook } from "./graphql";
import { json } from "./json";
import { jsx, jsxHook, tsx } from "./jsx";
import { markup, xml } from "./markup";
import { sql } from "./sql";
import { typescript } from "./typescript";
import type { LanguageDefinition } from "./definition";
import { REGISTRY } from "./registry";

/**
 * The languages we tokenize, by every name Prism (and so Obsidian) knows them by. A fence whose
 * language isn't here is left as plain text, as Obsidian does for names Prism doesn't know.
 */
export const languages: Record<string, Grammar> = {
  // languages others are built on come first (the parity suites take a grammar two languages
  // share as the first one's)
  json,
  webmanifest: json,
  css,
  javascript,
  js: javascript,
  jsdoc,
  markup,
  html: markup,
  mathml: markup,
  svg: markup,
  xml,
  ssml: xml,
  atom: xml,
  rss: xml,
  graphql,
  sql,
  typescript,
  ts: typescript,
  jsx,
  tsx,
};

/** The definitions of the languages in the registry, by every name of theirs. */
const definitions: Record<string, LanguageDefinition> = {};

// the languages that are modules of their own (src/languages/registry.ts, generated), after
// these: none of the above is built on them
for (const { names, definition } of REGISTRY) {
  for (const name of names) {
    if (Object.hasOwn(languages, name)) throw new Error(`language name "${name}" registered twice`);
    languages[name] = definition.grammar;
    definitions[name] = definition;
  }
}

/** Every language's `wrap` hook (Prism runs each on every token it writes, in any language). */
export const wrapHooks: Array<NonNullable<LanguageDefinition["wrap"]>> = REGISTRY.flatMap(
  ({ definition }) => (definition.wrap ? [definition.wrap] : []),
);

/** The grammar for a code fence's language name, if we have it. */
export function grammarFor(name: string): Grammar | undefined {
  return Object.hasOwn(languages, name) ? languages[name] : undefined;
}

/**
 * Tokenizes `text` as `language`, then runs the after-tokenize hooks Obsidian's Prism has for
 * that language name (js-templates in JavaScript and its relatives, then JSX's plain text): `Prism.highlight`'s tokens.
 * JavaScript's and TypeScript's first stage runs in one pass (src/fast/javascript.ts).
 */
export function tokenizeWithHooks(text: string, grammar: Grammar, language: string): TokenStream {
  const definition = Object.hasOwn(definitions, language) ? definitions[language] : undefined;
  const tokens = definition?.tokenize
    ? definition.tokenize(text, language)
    : grammar === languages.javascript
      ? tokenizeJs(text)
      : grammar === languages.typescript
        ? tokenizeTs(text)
        : tokenize(text, grammar);
  if (language === "graphql") graphqlHook(tokens);
  if (JS_TEMPLATE_LANGUAGES.has(language)) {
    jsTemplates(tokens, { grammarFor, tokenizeWithHooks, javascript: languages.javascript! });
  }
  if (language === "jsx" || language === "tsx") jsxHook(tokens);
  definition?.hook?.(tokens, language);
  return tokens;
}

/** How a code fence's language is tokenized, if we have it. */
export function tokenizerFor(name: string): ((text: string) => TokenStream) | undefined {
  const grammar = grammarFor(name);
  if (!grammar) return undefined;
  return (text) => tokenizeWithHooks(text, grammar, name);
}
