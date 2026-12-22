// Fire Opal: TextMate grammars (Shiki's scopes, exactly) run in JavaScript, coloured by VS Code /
// Shiki themes; grammars load on demand (`loadLanguages`). The default export is the rehype plugin.
export {
  compileTheme,
  fenceLanguages,
  FontStyle,
  hasScopes,
  highlightWithTheme,
  isLoaded,
  loadLanguages,
  type ScopedToken,
  scopeTokenizerFor,
  type Style,
  type TextmateTheme,
  Theme,
  type ThemedToken,
  themedHast,
  type ThemeRule,
} from "./textmate/index";
export { codeToHast, type CodeToHastOptions } from "./hast";
export { codeToHtml, type CodeToHtmlOptions } from "./html";
export {
  createHighlighter,
  type Highlighter,
  type HighlighterOptions,
  type ThemeToLoad,
} from "./highlighter";
export { default, rehypeFireOpal, type RehypeFireOpalOptions } from "./rehype";
export { type ThemeInput, type ThemeOptions } from "./style";
export {
  codeToTokens,
  codeToTokensBase,
  type CodeToTokensBaseOptions,
  type CodeToTokensOptions,
  codeToTokensWithThemes,
  type CodeToTokensWithThemesOptions,
  type LineToken,
  type LineTokenWithVariants,
  type TokenBase,
  type TokenExplanation,
  type TokensResult,
  type TokenStyles,
} from "./tokens";
