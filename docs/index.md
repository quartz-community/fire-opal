---
title: Fire Opal
---

Fire Opal is a syntax highlighter that runs TextMate grammars, VS Code's and Shiki's, in plain
JavaScript. It gives code the scopes Shiki gives it, character for character, and colours them with
any VS Code or Shiki theme, without Oniguruma or WebAssembly.

```ts title="example.ts" test
import { codeToHtml, loadLanguages } from "fire-opal";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);
const html = codeToHtml("const answer: number = 42;", { lang: "ts", theme: githubDark });
```

- **Shiki's scopes, exactly.** 390 languages, each checked against Shiki on real code and fuzz
  input. See [[languages/index|Languages]].
- **Loads what it uses.** A language's grammar is imported when it's first needed; importing the
  package loads none.
- **Fast when cold.** No WebAssembly to start, regexes compiled only where code needs them: a first
  highlight takes a fraction of Shiki's. See [[guides/performance|Performance]].
- **Linear time.** Highlighting time grows linearly with the text, one long line included.
- **Shiki's API and markup.** `codeToHtml`, `codeToHast`, `codeToTokens` and `createHighlighter`
  have Shiki's names, options and output, so CSS and code written for Shiki keep working.

## Start here

- [[getting-started|Getting started]]: install, load a language, highlight.
- [[consumers/index|Use it with…]] unified / rehype, markdown-it, marked, Eleventy, Astro, a
  server, the browser, Quartz, or your own renderer.
- [[guides/index|Guides]]: themes and dark mode, language names, coming from Shiki, adding a grammar.
- [[reference/index|Reference]]: every function, option and error.
- [[languages/index|Languages]]: every language with a sample.
- [[roadmap|Roadmap]]: what's planned next.

Fire Opal is MIT-licensed. Its grammars keep their own licences, all permissive (see
[LICENSE-THIRD-PARTY.md](https://github.com/quartz-community/fire-opal/blob/main/LICENSE-THIRD-PARTY.md)).
It was written for [Quartz](https://quartz.jzhao.xyz), which highlights code with it (this site's
code blocks too).
