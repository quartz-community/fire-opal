// What the code-to-… functions highlight with: a set of loaded languages and themes by name. The
// module-level functions use the default (`loadLanguages`' languages, themes only as JSON); each
// highlighter (`createHighlighter`) has its own.
import { noThemeNames, type ThemeByName } from "./style";
import { defaultLanguages, type Languages, hasScopes, type ScopedToken } from "./textmate/index";

export interface Context {
  languages: Languages;
  byName: ThemeByName;
}

export const defaultContext: Context = { languages: defaultLanguages, byName: noThemeNames };

/** A tokenizer: code in, its pieces with their scopes out. */
export type Tokenize = (code: string) => ScopedToken[];

/** Shiki's plain-text languages: the code split into lines, not tokenized. */
const PLAIN = new Set(["text", "plaintext", "txt", "plain"]);

/** Whether `lang` is one of Shiki's plain-text languages (or none). */
export function isPlainLanguage(lang: string | undefined): boolean {
  return !lang || PLAIN.has(lang.toLowerCase());
}

/**
 * The tokenizer for a language of the code-to-… functions: undefined for plain text; throws for a
 * language Fire Opal doesn't have, and for one that isn't loaded.
 */
export function tokenizerOf(
  lang: string | undefined,
  { languages }: Context,
): Tokenize | undefined {
  if (isPlainLanguage(lang)) return undefined;
  if (!hasScopes(lang!)) throw new Error(`fire-opal: no language "${lang}"`);
  return languages.scopeTokenizerFor(lang!)!;
}
