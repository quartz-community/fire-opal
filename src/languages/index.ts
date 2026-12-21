import type { Grammar } from "../core/grammar";
import type { TokenStream } from "../core/token";
import { tokenize } from "../core/tokenize";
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
import { refinerFor, type TokenStyle } from "../rich/index";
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
// these: none of the above is built on them. Each name is a getter that reads the definition on
// first use and then becomes a plain property: in the bundle that first read loads the language
// module (scripts/lazy-registry.ts).
for (const entry of REGISTRY) {
  const settle = () => {
    const definition = entry.definition;
    for (const name of entry.names) {
      Object.defineProperty(languages, name, {
        value: definition.grammar,
        enumerable: true,
        writable: true,
        configurable: true,
      });
      Object.defineProperty(definitions, name, {
        value: definition,
        enumerable: true,
        writable: true,
        configurable: true,
      });
    }
    return definition;
  };
  for (const name of entry.names) {
    if (Object.hasOwn(languages, name)) throw new Error(`language name "${name}" registered twice`);
    Object.defineProperty(languages, name, {
      get: () => settle().grammar,
      enumerable: true,
      configurable: true,
    });
    Object.defineProperty(definitions, name, {
      get: settle,
      enumerable: true,
      configurable: true,
    });
  }
}

let wraps: Array<NonNullable<LanguageDefinition["wrap"]>> | undefined;
/**
 * Every language's `wrap` hook (Prism runs each on every token it writes, in any language): the
 * registry marks the languages that have one, so only those are loaded for it.
 */
export function wrapHooks(): Array<NonNullable<LanguageDefinition["wrap"]>> {
  return (wraps ??= REGISTRY.flatMap((entry) =>
    entry.wrap && entry.definition.wrap ? [entry.definition.wrap] : [],
  ));
}

/** The grammar for a code fence's language name, if we have it. */
export function grammarFor(name: string): Grammar | undefined {
  return Object.hasOwn(languages, name) ? languages[name] : undefined;
}

/**
 * Tokenizes `text` as `language`, then runs the after-tokenize hooks Obsidian's Prism has for
 * that language name (js-templates in JavaScript and its relatives, then JSX's plain text): `Prism.highlight`'s tokens.
 * JavaScript and TypeScript go through the engine too: their one-pass first stage
 * (src/fast/javascript.ts, still exported) has been slower than the engine since the engine's text
 * index and memos (2026-12: JavaScript 131 vs 115 ms, TypeScript 44 vs 21 ms on their corpora).
 */
export function tokenizeWithHooks(text: string, grammar: Grammar, language: string): TokenStream {
  const definition = Object.hasOwn(definitions, language) ? definitions[language] : undefined;
  const tokens = definition?.tokenize
    ? definition.tokenize(text, language)
    : tokenize(text, grammar);
  if (language === "graphql") graphqlHook(tokens);
  if (JS_TEMPLATE_LANGUAGES.has(language)) {
    jsTemplates(tokens, { grammarFor, tokenizeWithHooks, javascript: languages.javascript! });
  }
  if (language === "jsx" || language === "tsx") jsxHook(tokens);
  definition?.hook?.(tokens, language);
  return tokens;
}

export interface TokenizerOptions {
  /**
   * `"obsidian"` (the default): Obsidian's tokens, exactly. `"rich"`: those, plus tokens for what
   * Obsidian leaves as plain text (types, property keys, parameters, property access, calls) in
   * the languages that have a refiner (src/rich/registry.ts: JavaScript, TypeScript, JSX, TSX,
   * Python), with classes Obsidian's themes already colour.
   */
  tokens?: TokenStyle;
}

/** The Prism ids of the languages above (the registry's have theirs in their definition). */
const BUILT_IN_IDS = new Map<Grammar, string>([
  [javascript, "javascript"],
  [jsx, "jsx"],
  [typescript, "typescript"],
  [tsx, "tsx"],
  [sql, "sql"],
]);

/** The Prism id of a fence's language name (for its rich refiner). */
function prismId(name: string, grammar: Grammar): string | undefined {
  if (Object.hasOwn(definitions, name)) return definitions[name]!.prism;
  return BUILT_IN_IDS.get(grammar);
}

/** How a code fence's language is tokenized, if we have it. */
export function tokenizerFor(
  name: string,
  options: TokenizerOptions = {},
): ((text: string) => TokenStream) | undefined {
  const grammar = grammarFor(name);
  if (!grammar) return undefined;
  const id = options.tokens === "rich" ? prismId(name, grammar) : undefined;
  const refine = id === undefined ? undefined : refinerFor(id);
  if (refine) return (text) => refine(tokenizeWithHooks(text, grammar, name));
  return (text) => tokenizeWithHooks(text, grammar, name);
}
