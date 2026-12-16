import type { Grammar } from "../core/grammar";
import { javascript, jsdoc } from "./javascript";
import { json } from "./json";

/**
 * The languages we tokenize, by every name Prism (and so Obsidian) knows them by. A fence whose
 * language isn't here is left as plain text, as Obsidian does for names Prism doesn't know.
 */
export const languages: Record<string, Grammar> = {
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
