# AGENTS.md

`fire-opal` (Fire Opal) runs TextMate grammars as vscode-textmate (Shiki's engine) runs them, in
plain JavaScript: the same scopes as Shiki for every character, coloured by VS Code / Shiki themes.

## Layout

| Path                            | What                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| ------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `src/textmate/index.ts`         | `loadLanguages`, `scopeTokenizerFor`, `highlightWithTheme`, `themedHast`, names and aliases (`OTHER_NAMES`: Prism's / Obsidian's fence names)                                                                                                                                                                                                                                                                                                                                                 |
| `src/textmate/engine.ts`        | the engine (its notes at the top): rules, regexes compiled on first use, long lines matched in windows                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/textmate/theme.ts`         | a theme's colours for a scope stack, by vscode-textmate's rules                                                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/textmate/grammars/`        | generated: one module per grammar (a chunk of its own in `dist/`), `manifest.json`, `licenses.json`. Never edit by hand                                                                                                                                                                                                                                                                                                                                                                       |
| `src/textmate/grammars-src/`    | Opal's own grammars (MIT), as `.tmLanguage.json`                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| `src/textmate/grammars-vendor/` | third-party grammars under permissive licences, pinned                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| `src/style.ts`                  | the theme options every output takes, and the CSS they write (a token's, the `<pre>`'s): strings, no markup                                                                                                                                                                                                                                                                                                                                                                                   |
| `src/tokens.ts`                 | `codeToTokensBase`, `codeToTokensWithThemes`, `codeToTokens` (Shiki's shapes): tokens per line, no markup                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/hast.ts`                   | `codeToHast` and `hastRenderer` (Shiki's `codeToHast` markup), used by the rehype plugin                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/html.ts`                   | `codeToHtml` and `htmlRenderer`: the same markup as a string (as `hast-util-to-html` writes it)                                                                                                                                                                                                                                                                                                                                                                                               |
| `src/lines.ts`                  | `styledLines`: code as lines of styled pieces, shared by `src/hast.ts` and `src/html.ts`                                                                                                                                                                                                                                                                                                                                                                                                      |
| `src/context.ts`                | `Context`: the languages (a `Languages` set) and theme names the code-to-… functions use; `defaultContext` for the module-level ones                                                                                                                                                                                                                                                                                                                                                          |
| `src/highlighter.ts`            | `createHighlighter`: Shiki's highlighter instance, its own `Languages` and themes by name                                                                                                                                                                                                                                                                                                                                                                                                     |
| `src/index.ts`, `src/core.ts`   | the entries `.` (core + the rehype plugin) and `fire-opal/core`; `fire-opal/rehype` is `src/rehype.ts` (tsup.config.ts, package.json "exports")                                                                                                                                                                                                                                                                                                                                               |
| `src/markdown-it.ts`            | the `fire-opal/markdown-it` entry: @shikijs/markdown-it's plugin (`default`, `fromHighlighter`, `setupMarkdownIt`); markdown-it typed structurally, never imported                                                                                                                                                                                                                                                                                                                            |
| `scripts/runtimes/`             | `check.mjs`: the smoke test (`smoke.mjs`) on Node, Bun, Deno and Chromium against the build, each byte for byte Node's (`npm run test:runtimes`; CI job `runtimes`)                                                                                                                                                                                                                                                                                                                           |
| `src/rehype.ts`                 | the rehype plugin: finds the blocks, renders them with `hastRenderer` (`@shikijs/rehype`'s markup: `pre.shiki`, `span.line`, `--shiki-<theme>` variables)                                                                                                                                                                                                                                                                                                                                     |
| `test/textmate/`                | engine and grammar tests (each against Shiki's scopes, or fixtures); `test/rehype.test.ts`: the plugin, its colours against Shiki's `codeToHast`; `test/hast.test.ts`, `test/tokens.test.ts`: `codeToHast` and the token functions against Shiki's; `test/html.test.ts`: `codeToHtml` against `hast-util-to-html`; `test/highlighter.test.ts`: instances; `test/entries.test.ts`: the built entries (dist/: build first); `test/markdown-it.test.ts`: the plugin against @shikijs/markdown-it |
| `test/inputs/`                  | the corpus (`corpus(id)`, see [docs/corpus.md](docs/corpus.md)), seeded fuzz (`rng`, `randomText`) and fuzz pieces per language for the tests                                                                                                                                                                                                                                                                                                                                                 |

## Generating grammars

- `npx tsx scripts/textmate/gen-grammar.ts [name …]`: Shiki's grammars (`@shikijs/langs`, pinned
  devDependency) compiled into `src/textmate/grammars/` (`compile.ts`, regexes translated by
  `onig-to-js.ts`). GPL or unlicensed grammars are never shipped (`EXCLUDED` in `gen-local.ts`).
- `npx tsx scripts/textmate/gen-local.ts`: the grammars in `grammars-src/` and `grammars-vendor/`,
  replacing Shiki's of the same id; also writes `licenses.json` and LICENSE-THIRD-PARTY.md
  (`licenses.ts`).
- `npx tsx scripts/textmate/gen-fences.ts`: `grammars/fences.ts`, the languages Markdown's, MDX's, MDC's
  and AsciiDoc's fence rules embed per info string (`fenceLanguages`); run after the two above.

## Checks

- **Exactness against Shiki**: `npx tsx scripts/textmate/check-grammars.ts [name …]` (Shiki's
  grammars: the scope stack of every non-space character on the corpus and fuzz input; 243/245
  exact, December 2026), `check-local.ts` (local grammars against vscode-textmate on the same
  grammar). `scripts/textmate/diff.ts <lang>` shows where colours differ, `parity.ts` colour parity
  per theme and speed.
- **Cold and warm speed**: `npm run build`, then `npx tsx scripts/textmate/cold.ts --main` (the
  package against Shiki, fresh processes).
- **Tests**: `npm test` (about a minute); the corpus tests use the files `npx tsx
scripts/fetch-corpus.ts` fetches into the git-ignored `.corpus/` (missing files are skipped).
- `npm run build`, `npx tsc --noEmit`, `npx prettier --check .` before committing.

## Notes

- Highlighting is synchronous once a language is loaded; `loadLanguages` imports a grammar's chunk
  and those of the languages it embeds. One registry per set of loaded languages (`Languages`: the
  module-level functions' `defaultLanguages`, and one per highlighter): a grammar's includes of
  other languages (Markdown's fences) resolve against what that set loaded, as in a Shiki
  highlighter.
- Engine state at module level is shared by every set and must stay safe to share: grammar data,
  compiled regexes (`compiled`, `regexesOf`) and fence tables never change once built; the
  scope-stack cache (`roots`) tags its per-grammar caches with the `Linked` they were computed for,
  so another registry recomputes them rather than reading them; the scan pool is used only inside
  one synchronous `tokenize`. A new module-level cache must be keyed by something per registry
  (a `Linked`), or hold only data that every registry would compute the same.
- A language's names: Shiki's id and aliases, plus Prism's names where a grammar exists (Obsidian's
  fences use them). The corpus is keyed by Prism's ids too (it was gathered for Opal's former Prism
  mode, removed); `check-grammars.ts` maps Shiki's names to them.
- Use npm in this repository (its own `package-lock.json`), never pnpm.
