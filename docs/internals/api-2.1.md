---
title: "Design: the 2.1 API"
---

> [!note] A design record
> This is the proposal fire-opal 2.1.0 (released 2026-12-23) was built from, kept as written once
> the work was done, earlier drafts included. For how to use the API, see the
> [[reference/index|reference]]; for what comes next, the [[roadmap|roadmap]].

## Why

Fire Opal 2.0's engine doesn't depend on rehype, but its package looks as if it did:

- One entry (`.`) holds the engine, the hast helpers and the rehype plugin, and `@types/hast` is a
  dependency.
- Tokens come as one flat list (`highlightWithTheme`). Most renderers want lines, as Shiki gives
  them (`codeToTokens`: `ThemedToken[][]`).
- There is no HTML string output. markdown-it, marked, Eleventy, Astro and server code want a
  string; today they need `hast-util-to-html` and the rehype plugin's markup rules.
- The multi-theme output (`--shiki-dark` variables, `defaultColor`, `light-dark()`) exists only
  inside the rehype plugin (`blockRenderer` in `src/rehype.ts`), so no other output can use it.
- One module-level registry. A consumer can't keep two sets of languages apart (tests, workers,
  two sites in one process), and later features (custom grammars) need somewhere to load into.

The goal is to support any consumer without costing the current ones anything. That comes down to
two rules:

1. **Layers, paid for on import.** The engine is at the bottom, then tokens, then outputs (hast,
   HTML, …), then adapters (rehype, markdown-it, …). Each output and adapter is its own entry, and
   none of them changes the engine. A consumer loads only the layers it imports, and grammar chunks
   stay as they are.
2. **Additive only.** `import … from "fire-opal"` keeps every 2.0 export with the same behaviour,
   and the rehype plugin's output stays byte-for-byte the same. Quartz and syntax-highlighting
   change nothing.

## Entries

| Entry                   | What                                                                                                       | Run-time imports |
| ----------------------- | ---------------------------------------------------------------------------------------------------------- | ---------------- |
| `fire-opal`             | as in 2.0, plus all of `core` (default export: the rehype plugin)                                          | none             |
| `fire-opal/core`        | languages, themes, scopes, the token functions, `codeToHast`, `codeToHtml`, `createHighlighter`; no plugin | none             |
| `fire-opal/rehype`      | `rehypeFireOpal` (also the default export)                                                                 | none             |
| `fire-opal/markdown-it` | `markdownItFireOpal` (default), `fromHighlighter`, `setupMarkdownIt`: @shikijs/markdown-it's plugin        | none             |

- One build: modules shared by entries are shared chunks, so every entry uses one set of loaded
  languages (`loadLanguages` from `core` loads them for the plugin from `rehype` too), and `.`'s
  functions are `core`'s.
- **No `fire-opal/hast` or `fire-opal/html`** (an earlier draft had them). A highlighter has Shiki's
  `codeToHast` and `codeToHtml`, so `core` has the markup code anyway; and that code is small: of
  2.1's 125 KB of non-grammar code, the rehype plugin is a 2 KB chunk, the tokens, HTML and
  highlighter code a 9 KB one, the engine the rest. Entries for 5% of the code weren't worth
  their upkeep, and bundlers drop the functions a consumer doesn't import (ESM) anyway. Adapters,
  which bring a framework's types or conventions, are what get entries.
- `@types/hast` stays a dependency: `core`'s types refer to it (`codeToHast`'s `Root`).

## Tokens per line: `codeToTokens`

Shiki's three functions, names and shapes as in Shiki 4.7 (checked against its source), with the
options Fire Opal supports:

```ts
import {
  codeToTokens,
  codeToTokensBase,
  codeToTokensWithThemes,
  loadLanguages,
} from "fire-opal/core";
import githubLight from "@shikijs/themes/github-light";
import githubDark from "@shikijs/themes/github-dark";

await loadLanguages(["ts"]);

// one theme: lines of { content, offset, color, fontStyle }
codeToTokensBase(code, { lang: "ts", theme: githubLight });

// several themes: lines of { content, offset, variants: { light: { color, fontStyle }, dark: … } }
codeToTokensWithThemes(code, { lang: "ts", themes: { light: githubLight, dark: githubDark } });

// either, with the code's colours: { tokens, fg, bg, themeName, rootStyle? }; with `themes`, each
// token's `htmlStyle` (the default theme's colour, the others' as CSS variables)
codeToTokens(code, {
  lang: "ts",
  themes: { light: githubLight, dark: githubDark },
  defaultColor: "dark",
});
```

- Tokens carry `offset`: the token's start in the code, as in Shiki.
- `includeExplanation: "scopeName"` adds each token's scopes (`explanation`: pieces with
  `scopes: [{ scopeName }]`), as Shiki gives them. `true` and `"tokenType"` throw.
- Lines split at `\r?\n` without the break. Empty lines are `[]`, and in plain text `[{ content:
"" }]`, as in Shiki. Plain-text tokens have no colour.
- Differences from Shiki, none of which shows:
  - Colours are lower case. Shiki's token colours are upper case, though its `fg`/`bg` are as the
    theme writes them.
  - A token can cover several of Shiki's, where only the token type or the language changes.
  - Explanation pieces with the same scopes are joined. Every character's scopes are Shiki's.
- No `grammarState`, `tokenizeMaxLineLength`, `colorReplacements` option or `colorsRendering`
  (they throw). A **theme's** `colorReplacements` is applied, as Shiki applies it.
- `highlightWithTheme` (flat tokens) stays.

## Outputs

`codeToHast(code, options)` and `codeToHtml(code, options)` take `lang` plus the theme options the
rehype plugin has today: `theme` | `themes`, `defaultColor` (including `"light-dark()"` and
`false`), `cssVariablePrefix`, `addLanguageClass`. They produce `@shikijs/rehype`'s markup
(`pre.shiki`, `span.line`). The plugin's `blockRenderer` and `themesOf` move to a shared module,
which both outputs and the plugin use.

- `codeToHtml` writes the string directly. A test checks it against
  `hast-util-to-html(codeToHast(…))` on the corpus.
- The rehype plugin calls `codeToHast`. Its output is checked byte-for-byte against 2.0's on the
  corpus before the refactor lands.
- **ANSI** (for CLIs and terminals) was left for later. It reads the same tokens per line (see the
  [[roadmap|roadmap]]).

## Adapters

**markdown-it** (`fire-opal/markdown-it`): @shikijs/markdown-it's plugin, its names, options and
markup.

```ts
import MarkdownIt from "markdown-it";
import markdownItFireOpal, { fromHighlighter } from "fire-opal/markdown-it";

const md = MarkdownIt().use(
  await markdownItFireOpal({ langs: ["ts", "py"], themes: { light, dark } }),
);
md.render(source);
// or with a highlighter of yours: md.use(fromHighlighter(hl, { theme: "nord" }))
```

- An earlier draft had `await markdownItFireOpal(md, options)`, falling back to markdown-it's own
  output for a language that isn't loaded, with a warning. Shiki's plugin is
  `md.use(await plugin(options))`, and a fence in a language that isn't loaded throws unless
  `fallbackLanguage` is set; 2.1 does as Shiki does (same name, same meaning).
- `langs` defaults to every language, as Shiki's (about 2 s to load them all).
- `<code>` gets the fence's classes, `language-<lang>` and its other attributes (markdown-it-attrs
  and the like), as Shiki's plugin writes them.
- markdown-it's instance is typed by what the plugin uses, so markdown-it 14 (with
  `@types/markdown-it`) and 15 both fit, and it is never imported. It is an optional peer
  dependency (`>=14`).
- Not supported (they throw): `transformers`, `parseMetaString` (it only feeds transformers),
  `langAlias`; markdown-it-async.
- Tested against @shikijs/markdown-it: the document but for the code blocks byte for byte, and each
  block where it shows (the `<pre>`'s classes and colours, `<code>`'s attributes, the text and
  every character's style), on Markdown files and a document of edge cases.

marked, Eleventy and Astro need no adapter of their own, nor does server code: `codeToHtml` is
one call there. The README showed each in a few lines (run as written; now
[[consumers/index|the consumer pages]]) rather than shipping a package for it. marked takes a `code` renderer rather than `marked-highlight`, which wraps what it
is given in a `<pre>` of its own; Eleventy takes the markdown-it plugin, Astro the rehype plugin.

## Highlighter instances: `createHighlighter`

```ts
import { createHighlighter } from "fire-opal/core";

const hl = await createHighlighter({
  langs: ["ts", "md"],
  themes: [githubLight, () => import("@shikijs/themes/github-dark")],
});
hl.codeToHtml(code, { lang: "ts", themes: { light: "github-light", dark: "github-dark" } });
await hl.loadLanguage("py");
hl.getLoadedLanguages(); // ["ts", "md", "py", …the embedded ones, and their other names]
```

- Shiki's shape: `themes` are themes to **load** (their JSON, or functions that import it), and the
  instance's functions take them by name. (An earlier draft had `themes: { light, dark }` as
  defaults for every call; in Shiki `themes` means the themes to load, so that would have given the
  name another meaning.) Members: the five code-to-… functions, `loadLanguage(...langs)`,
  `loadTheme(...themes)`, `getLoadedLanguages()`, `getLoadedThemes()`, `getTheme(name)`,
  `dispose()` / `Symbol.dispose`.
- Each highlighter has its own `Registry`, and a grammar's includes resolve against that
  highlighter's languages (as in Shiki). The module-level functions use a default set of languages,
  apart from every highlighter's.
- An unknown language name throws (Shiki's `createHighlighter` throws too); so do a grammar given as
  JSON (custom languages, not in 2.1), a theme given by name to load (Fire Opal ships no themes)
  and Shiki's other options (`engine`, `langAlias`, `warnings`).
- Shared between instances: grammar data, compiled regexes and fence tables, which never change once
  built. The engine's module-level state was checked: the scope-stack cache (`roots`) tags its
  per-grammar caches with the `Linked` (registry-specific) grammar they were computed for, so it is
  correct across instances; the scan pool is used only within one synchronous `tokenize`. Two
  instances used block by block are about 5% slower than one (the tagged caches are recomputed).
- Themes are compiled per theme object (`compileTheme`'s cache), as before.

## Names: same name, same meaning

`createHighlighter`, `codeToTokens`, `codeToHast` and `codeToHtml` are Shiki's names on purpose.
An option Fire Opal accepts behaves as in Shiki. An option of Shiki's it doesn't support
(`transformers`, `decorations`, `grammarState`, `tokenizeMaxLineLength`, …) **throws**, naming the
option, rather than being ignored. Wrong colours with no error would be the worse failure.
syntax-highlighting keeps its own warn-and-ignore for user config.

This is the groundwork for a Shiki-compatible facade (2.2 or later). 2.1 doesn't promise one.

## Runtimes

- **Node: 22, 24 and 26**, the full suite on each (a CI matrix). The draft said Node 20 and 22, then
  lowering `engines` to the oldest version that passes; but Node 20 reached its end of life on
  2026-04-30 (Node 18 before it), so `engines` stays `>=22`, Node's supported lines.
- **Bun, Deno and Chrome**: `scripts/runtimes/check.mjs` runs one smoke test (every output, a
  highlighter, a Markdown fence, a long line, code that exercises the regex features the engine
  relies on) against the build and fails unless each runtime gives Node's output byte for byte.
  Chrome gets it bundled by esbuild (the grammar chunks as chunks), served locally; the page
  posts its result back, so no Playwright. A CI job of its own (`runtimes`).
- What the engine needs of a runtime: regex lookbehind, Unicode property escapes and the `d` flag
  (match indices), and `Object.hasOwn`, so browsers from Chrome / Edge 90, Firefox 88 and
  Safari 16.4 (lookbehind). Only Chrome is tested.
- The README documented bundling (now [[consumers/browser|The browser]]): grammars are separate chunks, so a bundler emits them as chunks
  (loaded on demand), given code splitting or a dynamic-import-aware bundler.

## Not in 2.1, and why

| Feature                                                  | Why later                                                                                                                                                                                                                                                                                                                                                              |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Custom grammars** (`fire-opal/compile`)                | It means shipping the build-time compiler: `onig-to-js.ts` (1,700 lines), `oniguruma-parser` and `regex-patches.ts`. Exactness is only known by checking against vscode-textmate, which Fire Opal does at build time for its own grammars. Shipping it as a CLI (`.tmLanguage.json` → module) avoids the runtime cost. Needs `createHighlighter` first.                |
| **Line state for editors** (`tokenizeLine(line, state)`) | `tokenize` already runs line by line with a `Frame` stack as its state. Editors (CodeMirror 6, Monaco, and so Obsidian) need it exposed, comparable (to stop re-tokenizing once the state matches) and immutable, and `dropScopes` interning has to survive between calls. This is an engine change with a speed risk, so it should be measured before it is promised. |
| **Shiki transformers / decorations**                     | They are hast hooks with Shiki's internals (`this.tokens`, `this.options`, …) in reach. They can be supported only by copying those internals. Decide after the facade has users.                                                                                                                                                                                      |
| **Themes and grammars bundled as data**                  | Fire Opal ships no themes (`@shikijs/themes` has them). That stays: it keeps the package to grammars.                                                                                                                                                                                                                                                                  |

## Cost to current consumers

- **Quartz / syntax-highlighting.** No change. The `.` exports stay, and the plugin's output is
  checked byte-for-byte against 2.0.
- **Speed.** The rehype path gains a step (tokens per line, then hast) where it built hast
  directly. Gate: `scripts/textmate/cold.ts --main` and the warm benchmark no more than 2% slower,
  otherwise `codeToHast` keeps the direct path.
- **Size.** Measure each entry's own chunk (grammar chunks are unchanged). The target is
  `fire-opal/core` without any hast or markup code.
- **Maintenance.** Every output is tested against a reference: Shiki's `codeToTokens` and
  `codeToHast`, `hast-util-to-html`, and markdown-it's own rendering for the adapter. An adapter's
  framework is an optional peer dependency, types only.

## Work, in order (each a PR)

1. Move `blockRenderer` / `themesOf` to a shared module. Add `codeToHast`, and have the rehype
   plugin use it (byte-for-byte check, speed gate). Done.
2. `codeToTokens`, `codeToTokensBase`, `codeToTokensWithThemes` (lines, `offset`, `htmlStyle`,
   variants, `includeExplanation: "scopeName"`), tested against Shiki's on the corpus. Done; also
   applies a theme's `colorReplacements`.
3. `codeToHtml`, tested against `hast-util-to-html`. Done: byte for byte on the corpus (288
   languages and plain text, 6 theme configurations), about 1.6× as fast as `toHtml(codeToHast(…))`.
4. `createHighlighter` (a registry per instance; the module-level functions on a default
   instance), plus the check that the engine's module state can be shared. Done.
5. Entries in `package.json` and `tsup.config.ts`. A test imports each built entry and checks
   what each pulls in. Done: `core` and `rehype`, then `markdown-it` with step 6; no `hast` or
   `html` entries (see Entries).
6. The markdown-it adapter. Done: @shikijs/markdown-it's shape, tested against it.
7. The runtime CI matrix and `engines`. Done: Node 22, 24 and 26; Bun, Deno and Chrome by
   `scripts/runtimes/check.mjs`; `engines` stays `>=22` (see Runtimes).
8. README (a section per consumer), then a changeset (minor) and release. Done: marked, Eleventy,
   Astro and server code, each run as written; released as 2.1.0.

## Decisions

- Unsupported options **throw**, naming the option (December 2026).
- `fire-opal/markdown-it` ships in 2.1.
- `createHighlighter` is in `core` with all its methods; no separate `hast` / `html` entries.

## Open questions

- Which comes next after 2.1: the Shiki facade (adoption), line state (editors and Obsidian) or
  custom grammars? Each is a 2.x minor on top of `createHighlighter`. Answered on the
  [[roadmap|roadmap]]: custom grammars, as a precompile command, and ANSI output, in 2.2.
