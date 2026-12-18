# @quartz-community/opal

## 1.0.0

### Major Changes

- d38e004: First release. Opal tokenizes code exactly as Obsidian does (Prism 1.30.0 with Obsidian's components), without regular expressions: all 291 Prism languages that have a grammar, by their 395 names, token for token. Includes a rehype plugin (the default export), `tokenizerFor`, `toHast` and Obsidian's code colours (`@quartz-community/opal/styles.css`). Each language is loaded the first time a code block needs it.
