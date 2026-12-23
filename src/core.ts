// fire-opal/core: TextMate grammars (Shiki's scopes, exactly) run in JavaScript, coloured by VS Code /
// Shiki themes; grammars load on demand (`loadLanguages`). Everything but the adapters (the rehype
// plugin: fire-opal/rehype): tokens, hast and HTML outputs, highlighter instances.
export {
  type CompiledLanguage,
  compileTheme,
  fenceLanguages,
  FontStyle,
  hasScopes,
  highlightWithTheme,
  isLoaded,
  type LanguageInput,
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
export { type ANSIColorLevel, codeToANSI, type CodeToANSIOptions } from "./ansi";
export { codeToHast, type CodeToHastOptions } from "./hast";
export { codeToHtml, type CodeToHtmlOptions } from "./html";
export {
  createHighlighter,
  type Highlighter,
  type HighlighterOptions,
  type ThemeToLoad,
} from "./highlighter";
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
