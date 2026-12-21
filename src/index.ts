// Fire Opal: TextMate grammars (Shiki's scopes, exactly) run in JavaScript, coloured by VS Code /
// Shiki themes; grammars load on demand (`loadLanguages`). The Prism mode (Obsidian's tokens) is
// `fire-opal/prism`.
export {
  compileTheme,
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
