<p align="center"><img src="https://raw.githubusercontent.com/quartz-community/fire-opal/main/logo.svg" width="96" height="96" alt=""></p>

# fire-opal

Fire Opal is a syntax highlighter that runs TextMate grammars (VS Code's and Shiki's) in plain
JavaScript. It gives code the scopes Shiki gives it, character for character, and colours them with
any VS Code / Shiki theme, without Oniguruma or WebAssembly. Grammars load on demand, and a first
highlight costs a fraction of Shiki's. A rehype plugin writes the markup `@shikijs/rehype` writes.

- **Shiki's scopes, exactly.** 390 languages (167 more names): Shiki's grammars (245), Fire Opal's
  own (48) and vendored permissive ones (97), compiled to JavaScript regexes and run as
  vscode-textmate runs them. Each is checked against Shiki on the same grammar, on real code and
  fuzz input (`scripts/textmate/check-grammars.ts`, `scripts/textmate/check-local.ts`).
- **Loads what it uses.** `await loadLanguages([...])` imports a language's grammar (and the
  languages it embeds); highlighting is synchronous after that. Importing the package loads no
  grammar.
- **Fast when cold.** No WebAssembly to start, regexes compiled only where the code needs them:
  importing the package takes about 10 ms, and a first highlight a fraction of Shiki's
  (`scripts/textmate/cold.ts --main`).
- **Linear time.** What a rule's patterns found on a line is used again further on it (as
  Oniguruma's scanner does) and long lines are matched in windows, so highlighting time grows
  linearly with the text, one long line included (`scripts/textmate/growth.ts` checks every
  grammar). Grammar regexes that backtrack catastrophically (PureScript's strings after `(`) are
  replaced by equivalent ones, the same matches and captures (`scripts/textmate/regex-patches.ts`;
  `LICENSE-THIRD-PARTY.md` lists the grammars changed). Which injections apply to a scope stack
  is worked out from its parent's, so deep nesting under injections (`ts-tags`) stays linear too.

Like obsidian and quartz, opal is silica: the one that shows its colours.

## Installation

```bash
npm install fire-opal
```

## Usage

Entries: `fire-opal` (everything; its default export is the rehype plugin), `fire-opal/core`
(everything but the plugins), `fire-opal/rehype` (the rehype plugin) and `fire-opal/markdown-it`
(the markdown-it plugin); marked, Eleventy, Astro and server code: see [Other consumers](#other-consumers).
They share their modules, so languages loaded through one are loaded for
all.

```js
import { compileTheme, highlightWithTheme, loadLanguages, themedHast } from "fire-opal";
import githubDark from "@shikijs/themes/github-dark"; // any VS Code / Shiki theme's JSON

await loadLanguages(["ts", "python"]); // any of a language's names

const theme = compileTheme(githubDark);
const tokens = highlightWithTheme("const a: number = 1;", "ts", theme);
// [{ content: "const", color: "#f97583", fontStyle: 0 }, …]
const hast = themedHast(tokens, theme); // <span style="color:…"> per token, as hast
```

| Function                                         | What it does                                                                                                                                                                                                                                                                                                                                                                                                           |
| ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `loadLanguages(names)`                           | Loads languages by any name (unknown names are skipped), with the languages they embed; resolves to their ids. Loading a language again costs nothing.                                                                                                                                                                                                                                                                 |
| `hasScopes(name)` / `isLoaded(name)`             | Whether Fire Opal has the language / has loaded it.                                                                                                                                                                                                                                                                                                                                                                    |
| `fenceLanguages(host, info)`                     | The languages Markdown's, MDX's, MDC's or AsciiDoc's grammar embeds for a code block's info string (` ```py `, `[source,py]`), by the host's own fence rules (Markdown's `rpy` is Python), once the host is loaded: load them to highlight such blocks.                                                                                                                                                                |
| `scopeTokenizerFor(name)`                        | `(code) => [{ content, scopes }]`, the TextMate scope stack of each piece. Undefined for an unknown language; throws for one not loaded yet.                                                                                                                                                                                                                                                                           |
| `compileTheme(theme)`                            | A theme (`{ settings / tokenColors, colors }`) compiled once (cached per object).                                                                                                                                                                                                                                                                                                                                      |
| `highlightWithTheme(code, name, theme)`          | Tokens with their colour and font style (vscode-textmate's bits: 1 italic, 2 bold, 4 underline, 8 strikethrough), neighbours of the same style merged.                                                                                                                                                                                                                                                                 |
| `themedHast(tokens, theme)`                      | The tokens as hast spans (text in the theme's foreground colour stays plain).                                                                                                                                                                                                                                                                                                                                          |
| `codeToHast(code, options)`                      | Shiki's `codeToHast`: a root with one `<pre class="shiki">`, the markup the rehype plugin writes. Options: `lang` (default `"text"`: plain text, as are `"plaintext"`, `"txt"`, `"plain"`) and the plugin's theme options (`theme` or `themes`, `defaultColor`, `cssVariablePrefix`). Throws for a language Fire Opal doesn't have or hasn't loaded, and for an option it doesn't support (Shiki's `transformers`, …). |
| `codeToHtml(code, options)`                      | Shiki's `codeToHtml`: `codeToHast`'s `<pre>` as a string, byte for byte what `hast-util-to-html` writes for it, without building hast. Same options and errors as `codeToHast`.                                                                                                                                                                                                                                        |
| `codeToTokensBase(code, { lang, theme })`        | Shiki's `codeToTokensBase`: tokens per line, `{ content, offset, color, fontStyle }`. `includeExplanation: "scopeName"` adds each token's TextMate scopes (`explanation`). Plain text as in `codeToHast`.                                                                                                                                                                                                              |
| `codeToTokensWithThemes(code, { lang, themes })` | Shiki's `codeToTokensWithThemes`: tokens per line with their style in each theme (`variants`, by the themes' keys).                                                                                                                                                                                                                                                                                                    |
| `codeToTokens(code, options)`                    | Shiki's `codeToTokens`: `{ tokens, fg, bg, themeName, rootStyle }`; with `themes` (and `defaultColor`, `cssVariablePrefix`), each token's `htmlStyle`.                                                                                                                                                                                                                                                                 |

The token functions give Shiki's shapes. Colours are lower case (Shiki's token colours are
upper case), and a token can cover several of Shiki's where only the token type or the language
changes, which doesn't show.

### Highlighter instances

The functions above share one set of languages (`loadLanguages`). `createHighlighter` makes a
highlighter with its own, as Shiki's does, and its functions take its themes by name:

```ts
import { createHighlighter } from "fire-opal";
import githubLight from "@shikijs/themes/github-light";

const hl = await createHighlighter({
  langs: ["ts", "md"],
  themes: [githubLight, () => import("@shikijs/themes/github-dark")],
});
hl.codeToHtml(code, { lang: "ts", themes: { light: "github-light", dark: "github-dark" } });
await hl.loadLanguage("python");
hl.getLoadedLanguages(); // ids and other names, embedded languages too
hl.dispose();
```

- Its members are Shiki's: `codeToTokensBase`, `codeToTokensWithThemes`, `codeToTokens`,
  `codeToHast`, `codeToHtml`, `loadLanguage(...langs)`, `loadTheme(...themes)`,
  `getLoadedLanguages()`, `getLoadedThemes()`, `getTheme(name)` and `dispose()` (also
  `Symbol.dispose`). After `dispose` it throws.
- Languages are Fire Opal's own grammars, by name. An unknown name throws, and so does a grammar
  given as JSON (a custom language). Fire Opal has no themes of its own, so a theme is its JSON, or
  a function that imports it.
- A grammar's includes resolve against the highlighter's languages: a Markdown fence in Python is
  highlighted in a highlighter that loaded Python, whatever the module-level functions or another
  highlighter loaded.
- Instances share the grammars' data and compiled regexes, so a second one costs only linking its
  grammars. Two instances used in turn are about 5% slower than one.

A language embedded in another (a Markdown fence, `<script>` in HTML) is highlighted inside it once
it is loaded, as in a Shiki highlighter with those languages. Names are Shiki's ids and aliases, and
Prism's (`apacheconf`, `django`, `vbnet`, `arduino`, …) where there is a grammar for the language.

Where the scopes can differ from Shiki's: Oniguruma gives up a search past its backtracking limit,
and Shiki then leaves the rest of that line unscoped, while Fire Opal's regexes still match there.
Real code doesn't reach the limit, but random text can: two of Shiki's grammars are exact on the
corpus and not on all fuzz input, CSS (94% of its fuzz characters: a selector's lookahead over a
long run of letters without spaces or punctuation, `darkturquoisesinfeConvolveMatrix…`) and
GDScript (96%: a long run of names and symbols). Lines over 3,000 characters are matched in windows
(a regex sees 300 characters back and 3,000 ahead), so a construct that a regex only recognises by
looking further than that can be scoped differently there.

## Rehype plugin

```js
import rehypeFireOpal from "fire-opal"; // also a named export: { rehypeFireOpal }
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

unified()
  .use(remarkParse)
  .use(remarkRehype)
  .use(rehypeFireOpal, { themes: { light: githubLight, dark: githubDark } })
  .use(rehypeStringify);
```

It highlights each `<pre><code class="language-…">` (or `lang-…`), after loading the languages the
tree uses (the plugin is async), and writes Shiki's markup: `<pre class="shiki …" style="…"
tabindex="0">`, a `<span class="line">` per line and a styled `<span>` per token, so CSS written for
Shiki applies. A block whose language Fire Opal doesn't know (`text`, `dataview`) is left alone, as
is a block without a language class.

| Option              | Default                       | What it does                                                                                                                                                                                                                                                                                                            |
| ------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `theme`             |                               | One theme (a theme's JSON or a `Theme`).                                                                                                                                                                                                                                                                                |
| `themes`            |                               | Several, by name (`{ light, dark, … }`): the default one's colours as `color`, the others' as CSS variables (`--shiki-dark`, `--shiki-dark-bg`, …); every theme's font styles as variables (`--shiki-light-font-style`, `--shiki-dark-font-weight`, …), as Shiki writes them. A theme given as `undefined` is left out. |
| `defaultColor`      | `"light"`, or the first theme | The theme written as plain `color` / `background-color`; `"light-dark()"`: CSS's `light-dark()` of the `light` and `dark` themes; `false`: every theme as variables only.                                                                                                                                               |
| `cssVariablePrefix` | `"--shiki-"`                  | The variables' prefix.                                                                                                                                                                                                                                                                                                  |
| `addLanguageClass`  | `false`                       | Keep `class="language-…"` on `<code>`.                                                                                                                                                                                                                                                                                  |
| `defaultLanguage`   |                               | The language of blocks without a language class.                                                                                                                                                                                                                                                                        |

With several themes, switch them in CSS as with Shiki, e.g.:

```css
.shiki span {
  font-style: var(--shiki-light-font-style);
  font-weight: var(--shiki-light-font-weight);
  text-decoration: var(--shiki-light-text-decoration);
}
@media (prefers-color-scheme: dark) {
  .shiki,
  .shiki span {
    color: var(--shiki-dark) !important;
    background-color: var(--shiki-dark-bg) !important;
    font-style: var(--shiki-dark-font-style) !important;
    font-weight: var(--shiki-dark-font-weight) !important;
    text-decoration: var(--shiki-dark-text-decoration) !important;
  }
}
```

The markup differs from Shiki's `codeToHast` only where it doesn't show: text in the theme's
default colour (and no font style) is plain text, not a `<span>`; spaces stay in the token they
follow (Shiki moves them to the next one); token colours are lower case, and `#rrggbbff` is
written `#rrggbb`.

## markdown-it plugin

`fire-opal/markdown-it` is @shikijs/markdown-it's plugin with Fire Opal, the same options and
markup (Shiki's `<pre>`, the fence's `language-…` class and attributes on `<code>`):

```ts
import MarkdownIt from "markdown-it";
import markdownItFireOpal from "fire-opal/markdown-it";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

const md = MarkdownIt().use(
  await markdownItFireOpal({
    langs: ["ts", "python"], // default: every language (about 2 s to load them all)
    themes: { light: githubLight, dark: githubDark },
    fallbackLanguage: "text",
  }),
);
md.render(source);
```

- Options: the theme options, `langs`, `defaultLanguage` (a fence without a language, default
  `"text"`), `fallbackLanguage` and `trimEndingNewline` (default true). Others of Shiki's
  (`transformers`, `parseMetaString`, …) throw.
- As in Shiki, a fence in a language that isn't loaded **throws** unless `fallbackLanguage` is set.
- `fromHighlighter(highlighter, options)` and `setupMarkdownIt(md, highlighter, options)` take a
  highlighter of yours (`createHighlighter`), whose themes are then given by name.
- markdown-it 14 and 15. It is an optional peer dependency: the plugin never imports it.

## Other consumers

Anything else needs no adapter: load the languages, then `codeToHtml` (or `codeToHast`) is one
call. These were each run as written (marked 18, Eleventy 3.1, Astro 7.5; December 2026).

### marked

Load each block's language in `walkTokens` (marked's `async` mode), then render it in `code`;
`false` leaves a block in a language Fire Opal doesn't have to marked:

```js
import { Marked } from "marked";
import { codeToHtml, isLoaded, loadLanguages } from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

const themes = { light: githubLight, dark: githubDark };
const language = (lang) => lang?.match(/^\S+/)?.[0] ?? ""; // "ts title=x" → "ts"

const marked = new Marked({
  async: true,
  async walkTokens(token) {
    if (token.type === "code") await loadLanguages([language(token.lang)]); // unknown names are skipped
  },
  renderer: {
    code({ text, lang }) {
      const name = language(lang);
      return isLoaded(name) ? codeToHtml(text, { lang: name, themes }) + "\n" : false;
    },
  },
});

const html = await marked.parse(source);
```

### Eleventy

Eleventy's Markdown is markdown-it, so it takes the markdown-it plugin; the configuration function
can be async:

```js
// eleventy.config.js
import markdownItFireOpal from "fire-opal/markdown-it";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

export default async function (eleventyConfig) {
  const fireOpal = await markdownItFireOpal({
    langs: ["ts", "python", "html"],
    themes: { light: githubLight, dark: githubDark },
    fallbackLanguage: "text",
  });
  eleventyConfig.amendLibrary("md", (md) => md.use(fireOpal));
}
```

### Astro

Markdown takes the rehype plugin, with Astro's own highlighting turned off (`syntaxHighlight`
belongs under `markdown`, not in `unified()`):

```js
// astro.config.mjs
import { defineConfig } from "astro/config";
import { unified } from "@astrojs/markdown-remark";
import rehypeFireOpal from "fire-opal/rehype";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

export default defineConfig({
  markdown: {
    syntaxHighlight: false,
    processor: unified({
      rehypePlugins: [[rehypeFireOpal, { themes: { light: githubLight, dark: githubDark } }]],
    }),
  },
});
```

In a component, `codeToHtml` and `set:html`:

```astro
---
import { codeToHtml, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["python"]);
const html = codeToHtml("print('hi')", { lang: "python", theme: githubDark });
---
<Fragment set:html={html} />
```

### Server code

A highlighter made once at start-up, its languages and themes loaded; each request is then
synchronous:

```js
import { createServer } from "node:http";
import { createHighlighter } from "fire-opal/core";

const highlighter = await createHighlighter({
  langs: ["ts", "python", "rust"],
  themes: [() => import("@shikijs/themes/github-dark")],
});

createServer(async (req, res) => {
  const lang = new URL(req.url, "http://localhost").searchParams.get("lang") ?? "text";
  let code = "";
  for await (const chunk of req) code += chunk;
  try {
    res.setHeader("content-type", "text/html; charset=utf-8");
    res.end(highlighter.codeToHtml(code, { lang, theme: "github-dark" }));
  } catch (e) {
    res.statusCode = 400; // a language Fire Opal doesn't have, or the highlighter didn't load
    res.end(e.message);
  }
}).listen(3000);
```

## Themes

Any VS Code / Shiki theme's JSON (`tokenColors`, or Shiki's `settings`, and `colors`):
`@shikijs/themes` has Shiki's, and a VS Code extension's theme file works as it is. Fire Opal ships
no themes. Colours are resolved by vscode-textmate's rules, so they are Shiki's.

## Runtimes

Node 22 and later (CI runs the tests on 22, 24 and 26), Bun, Deno and browsers. CI also runs a
smoke test on Bun, Deno and Chrome (`npm run test:runtimes`, after `npm run build`), which must
give Node's output byte for byte. The engine needs regex lookbehind, Unicode property escapes,
the `d` flag and `Object.hasOwn`: Chrome / Edge 90, Firefox 88, Safari 16.4 and later.

In a browser bundle, each grammar is a chunk of its own, imported by `loadLanguages` (a dynamic
`import()`): with code splitting (esbuild's `splitting`, Vite, Rollup, webpack) only the
languages a page loads are downloaded.

## Speed

Against Shiki 4.7 (Oniguruma), on the same machine, 4,000 characters of real code
(`scripts/textmate/cold.ts --main`, best of 5 fresh processes, ms):

| Language   | Fire Opal: import + load + first highlight | Shiki |
| ---------- | ------------------------------------------ | ----- |
| JavaScript | 35                                         | 206   |
| TypeScript | 42                                         | 235   |
| Python     | 16                                         | 98    |
| Rust       | 12                                         | 80    |
| C++        | 110                                        | 356   |
| HTML       | 46                                         | 266   |
| Markdown   | 16                                         | 81    |

Warm (the grammar's regexes compiled), Fire Opal is a median 4.2 times as fast as Shiki over its
grammars (`scripts/textmate/check-grammars.ts`).

## License

MIT. The grammars keep their own licences, all permissive (MIT, Apache-2.0, BSD, ISC, the
Unlicense and the TextMate bundles' grant; Shiki's GPL, MPL-2.0 and unlicensed grammars are replaced
by Fire Opal's own or other permissive ones), listed with their sources and texts in
[LICENSE-THIRD-PARTY.md](LICENSE-THIRD-PARTY.md).
