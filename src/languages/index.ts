import type { Grammar } from "../core/grammar";
import type { TokenStream } from "../core/token";
import { tokenize } from "../core/tokenize";
import { tokenizeJs } from "../fast/javascript";
import { css } from "./css";
import { javascript, jsdoc } from "./javascript";
import { json } from "./json";

/**
 * The languages we tokenize, by every name Prism (and so Obsidian) knows them by. A fence whose
 * language isn't here is left as plain text, as Obsidian does for names Prism doesn't know.
 */
export const languages: Record<string, Grammar> = {
  css,
  javascript,
  js: javascript,
  jsdoc,
  json,
  webmanifest: json,
};

/** The grammar for a code fence's language name, if we have it. */
export function grammarFor(name: string): Grammar | undefined {
  return Object.hasOwn(languages, name) ? languages[name] : undefined;
}

/**
 * How a code fence's language is tokenized, if we have it: a language with a single-pass first
 * stage (JavaScript) uses it, the others the pattern engine. The result is the same either way.
 */
export function tokenizerFor(name: string): ((text: string) => TokenStream) | undefined {
  const grammar = grammarFor(name);
  if (!grammar) return undefined;
  if (grammar === languages.javascript) return tokenizeJs;
  return (text) => tokenize(text, grammar);
}
