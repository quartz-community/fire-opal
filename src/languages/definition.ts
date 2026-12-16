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
   * The language's after-tokenize hook, if Obsidian's Prism has one that applies to it: run on
   * the tokens of a fence in this language (by any of its names).
   */
  hook?: (tokens: TokenStream) => void;
}
