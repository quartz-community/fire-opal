// A language as a module: `src/languages/<prism id>.ts` exports `definition`, and
// `scripts/gen-registry.ts` writes `registry.ts` from them (every name Prism knows it by, in an
// order where languages come after the ones they are built on).
import type { Grammar } from "../core/grammar";
import type { TokenStream } from "../core/token";

export interface LanguageDefinition {
  /** Prism's id for the language (`components.json`), e.g. "python". */
  prism: string;
  grammar: Grammar;
  /**
   * How the language tokenizes, where Obsidian's Prism has before-tokenize hooks for it that change
   * the code or the grammar (markup-templating's placeholders: PHP, Handlebars, EJS, …).
   * `name` is the fence's language name: Prism's hooks check `env.language`, so an alias can
   * behave differently from the id. Without it: the grammar, by the engine.
   */
  tokenize?: (text: string, name: string) => TokenStream;
  /**
   * The language's after-tokenize hook, if Obsidian's Prism has one that applies to it: run on
   * the tokens of a fence in this language, with the fence's language name (see `tokenize`).
   */
  hook?: (tokens: TokenStream, name: string) => void;
}
