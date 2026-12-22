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
export { default, rehypeFireOpal, type RehypeFireOpalOptions } from "./rehype";
