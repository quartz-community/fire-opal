// The Prism mode (`fire-opal/prism`): Obsidian's tokens, exactly (Prism 1.30's, from hand-written
// matchers), with a rehype plugin and Obsidian's code colours (`fire-opal/styles.css`). Its 291
// languages are a few MB of code: an entry of its own, so that importing the rich mode (the main
// entry) doesn't load them.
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
