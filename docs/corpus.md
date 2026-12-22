# Real code to compare on

The exactness checks compare Fire Opal's scopes with Shiki's on real files
(`scripts/textmate/check-grammars.ts`, `check-local.ts` and the tests in `test/textmate/`, through
`corpus(id)` in `test/inputs/corpus.ts`). Languages are named by Prism's ids (the corpus was gathered
for Opal's former Prism mode); `check-grammars.ts` maps Shiki's names to them. The real files come
from four sources;
`npx tsx scripts/fetch-corpus.ts [ids…]` fetches all of them into the git-ignored `.corpus/`
(CI does too). Nothing of them is committed: only where they come from, at pinned commits.

| Source           | Where it is listed                                           | What it gives                                                                                           |
| ---------------- | ------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------- |
| Local files      | `test/corpus/<id>.txt` (paths; missing ones skipped)         | whatever is on the machine (`/nix/store`, `~/Repos`)                                                    |
| RosettaCode      | `test/corpus/rosetta.json` (Prism id → RosettaCode language) | hundreds to thousands of small programs per language, 123 languages (`acmeism/RosettaCodeData`, pinned) |
| GitHub           | `test/corpus/github.json` (repositories, commits, paths)     | real projects' files: `scripts/find-github-corpus.mjs <id>` finds them (below)                          |
| Prism's fixtures | (all of them)                                                | PrismJS v1.30.0's `tests/languages/<id>/*.test`: 2 to 30 snippets for every language                    |

`corpus()` takes up to 300 files from each of RosettaCode and GitHub (every nth), all listed
local files and all fixtures.

## Finding files on GitHub

`node scripts/find-github-corpus.mjs <id>… [--repos 15] [--per-repo 10] [--max 300]` adds a
language's files to `test/corpus/github.json`, pinned to each repository's current commit:

1. the most-starred repositories whose language (GitHub's, by Linguist) is the language;
2. if that gives too few, GitHub code search by extension or file name.

The language's Linguist name, extensions and file names are in `test/corpus/linguist.json`
(generated from Linguist's `languages.yml`, with hand-checked overrides: `jsx` → JavaScript's
`.jsx` files, `arduino` → C++'s `.ino`, `rest` → reStructuredText, …). Languages Linguist doesn't
know have `language: null` and are found by extension or file name only. A file that isn't really
in the language still tests something (parity holds for any input), but tests less.

Already in `github.json`: Obsidian themes' SCSS, Sass and Less (and more Sass and Less from
GitHub), LaTeX from Obsidian plugins, Makefiles from well-known projects.

## Coverage of Prism's 297 languages (December 2026)

|                                  | Languages | Source                                                                                      |
| -------------------------------- | --------- | ------------------------------------------------------------------------------------------- |
| RosettaCode has 50 or more files | 89        | RosettaCode (and GitHub where wanted)                                                       |
| Linguist knows them              | 135       | GitHub repositories in the language, code search                                            |
| Helpers and variants             | 18        | through their parent language (`clike`, `jsdoc`, `xml-doc`, `markup-templating`, `t4-*`, …) |
| Neither                          | 55        | GitHub code search by extension or file name for 41 of them; fixtures only for 14           |

Found by extension or file name (41 languages, at most 100 files each): most have 50 to 100
files from 10 to 60 repositories. Thin so far: `xeora` (1 file), `chaiscript`, `mizar`, `nevod` (10
each, one repository), `n1ql` (14), `keyman` (23), `pure` (24), `birb` (27), `bbj` (33), `psl`
(39); and among those Linguist knows, `git` (commit messages, 26).

The 14 with no extension or file name to search for, and where their text could come from:

| Language                                       | Possible source                                                                                                                                                 |
| ---------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `csp`, `hsts`, `hpkp`                          | HTTP response headers: of well-known sites (`curl -I`), or the header values in web-server configurations on GitHub (code search for `Content-Security-Policy`) |
| `javastacktrace`, `jsstacktrace`               | stack traces in GitHub issues (`gh search issues "Exception in thread"`, `"at Object.<anonymous>"`), the code blocks of the bodies                              |
| `uri`                                          | the URLs in any of the other languages' files                                                                                                                   |
| `excel-formula`                                | the formulas in spreadsheets on GitHub (`.xlsx` in test data, unzipped)                                                                                         |
| `icu-message-format`                           | message catalogs of projects using ICU or FormatJS (code search for `{count, plural,`)                                                                          |
| `mongodb`                                      | mongo shell scripts (code search for `db.getCollection(`)                                                                                                       |
| `asmatmel`                                     | AVR projects' assembly (`.asm`, `.S` in repositories about AVR)                                                                                                 |
| `ichigojam`, `peoplecode`, `parser`, `uorazor` | niche: fixtures only so far (community sites, `.p` files of Parser3 projects, …)                                                                                |
