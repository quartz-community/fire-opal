export type { Grammar, Match, Matcher, Pattern } from "./core/grammar";
export { Token, type TokenStream } from "./core/token";
export { tokenize } from "./core/tokenize";
export { type Category, category } from "./category";
export { grammarFor, languages, tokenizerFor, type TokenizerOptions } from "./languages";
export { RefinedToken, type TokenStyle, withoutRefinements } from "./rich/index";
export { type RenderOptions, toHast } from "./render";
export { default as rehypeHighlight, highlightElement, type HighlightOptions } from "./rehype";
export { default } from "./rehype";
export { lexJsStage1, tokenizeJs } from "./fast/javascript";
export {
  compileTheme,
  hasScopes,
  highlightWithTheme,
  type ScopedToken,
  scopeTokenizerFor,
  type Style,
  type TextmateTheme,
  Theme,
  type ThemedToken,
  themedHast,
  type ThemeRule,
} from "./textmate/index";
