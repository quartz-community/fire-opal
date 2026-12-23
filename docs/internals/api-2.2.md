---
title: "Proposal: the 2.2 API"
---

Status: built, both the compile command and `codeToANSI`. Where the build differs from what was
proposed, the text says how and why ([[guides/your-own-grammar|Your own grammar]] and
[[reference/functions#codetoansi|`codeToANSI`]] have how to use them).

## Why

2.1 made Fire Opal usable from any consumer, but only with the 390 languages it ships. A language
gets in today only by a pull request to the package ([[guides/adding-a-grammar|Adding a grammar]]),
and `createHighlighter` refuses a grammar given as JSON. That leaves out private DSLs, a project's
own config formats, and grammars that can't be shipped (GPL, MPL, no licence) but can be used.

The rest of 2.x builds on this: the run-time compiler (`fire-opal/compile`) is the same compiler,
and an editor's line state matters most to people with grammars of their own.

ANSI output comes along because it's small and self-contained: tokens per line (2.1's
`codeToTokensBase`) to escape codes.

The rules stay 2.1's: additive only (every 2.1 export behaves as before, the rehype plugin's output
is byte-for-byte the same), and same name, same meaning.

## Your own grammars: a precompile command

Fire Opal's grammars are compiled when the package is built: each grammar's Oniguruma regexes are
translated to JavaScript regexes (`src/compile/onig-to-js.ts`, 1,700 lines, on
`oniguruma-parser`), its rules packed into the engine's format (`src/compile/grammar.ts`), and
the result checked against vscode-textmate. 2.2 ships that pipeline as a command.

```sh
npx fire-opal compile mylang.tmLanguage.json --out src/mylang.js
npx fire-opal compile mylang.tmLanguage.json --out src/mylang.js --check samples/*.mylang
```

```js
import { createHighlighter } from "fire-opal/core";
import mylang from "./mylang.js";
import githubDark from "@shikijs/themes/github-dark";

const hl = await createHighlighter({ langs: ["ts", mylang], themes: [githubDark] });
hl.codeToHtml(code, { lang: "mylang", theme: "github-dark" });
```

### The module

- Plain data: the grammar in the engine's format (`GrammarData`, as `src/textmate/grammars/<id>.ts`
  has it), plus the language's names: `id` from the file's name (as Fire Opal's own grammars,
  rather than from the grammar's `name`, which is often a display name), `aliases` and `display`
  from the grammar's `aliases` and `displayName`, or the command's options. It imports nothing at run time, so any
  bundler takes it.
- **A format version.** The engine's format is internal and can change in a minor. A module records
  the version it was compiled for; a Fire Opal that can't read it throws, naming both versions
  ("recompile with fire-opal x.y"). Format changes are listed in the changelog.
- `.tmLanguage.json` in (vscode-textmate's JSON form), only. Plist, YAML and CSON are converted
  first, as Fire Opal does for vendored grammars; the command's error for another file says how. A
  `.sublime-syntax` file isn't a TextMate grammar, and the error says so (see Decisions).

### Loading it

- `createHighlighter({ langs })`, `highlighter.loadLanguage(…)` and the module-level
  `loadLanguages([…])` take a compiled module wherever they take a name. A grammar given as JSON
  still throws, now pointing at the command.
- **Includes.** A grammar that includes another (`source.js`, `text.html.basic#tags`) gets it from
  the languages loaded, as Fire Opal's own grammars do. The command records the scopes it includes;
  those Fire Opal has are loaded with the module (its `embedded`), the others must be loaded by the
  caller. The command lists those others when it compiles; at run time an include of a language
  that isn't loaded matches nothing, silently, as in vscode-textmate (see Decisions).
- **Injections** compile as Fire Opal's own grammars' do (`injectTo`, `injectionSelector`).
- **A name Fire Opal already has** (a module whose id is `json`, say): the module replaces Fire
  Opal's grammar in that highlighter, or in the module-level set, as a custom language with a
  bundled name does in Shiki.

### The checks

What makes Fire Opal's grammars trustworthy is that each is checked. The command runs the same
checks on yours, and says what it found:

| Check                                                                                 | Without `--check`                     | With `--check <files>`           |
| ------------------------------------------------------------------------------------- | ------------------------------------- | -------------------------------- |
| Every regex translated (the module highlights everything Oniguruma would)             | fails, naming each regex and its rule | fails                            |
| Scopes equal vscode-textmate's, for every character (the files given, and fuzz input) | not run                               | fails, with the first difference |
| Time grows linearly (long and repetitive input)                                       | warns, naming the slow text           | warns                            |

- Today every regex of Fire Opal's 421 grammars translates (no manifest entry has `untranslated`),
  so the first check should rarely fail; when it does, the regex is one the translator doesn't know.
- The scope check needs Shiki (vscode-textmate and Oniguruma, with its grammars): an optional peer
  dependency, needed only with `--check`, so the command itself stays light. (Proposed:
  vscode-textmate and vscode-oniguruma. But a grammar that includes another needs that one's JSON
  on the vscode-textmate side, which Fire Opal doesn't ship; Shiki has them, and it's the
  reference Fire Opal's own grammars are checked against.)
- The growth warning names the text that was slow (a token repeated, brackets nested, …), not the
  rule: which regex backtracks shows only by trying each, which the command doesn't. The texts are
  those `scripts/textmate/growth.ts` uses on Fire Opal's grammars (`src/compile/growth.ts`); they
  catch clear cases, not every one.
- Fire Opal fixes catastrophic backtracking in its own grammars by hand
  (`scripts/textmate/regex-patches.ts`, each patch checked to match the same). A user's grammar
  gets a warning, not a patch: it's your grammar, and it highlights as it would in VS Code.

### Packaging

The command is a `bin` of the fire-opal package (`fire-opal compile`), and its code a chunk only the
command imports: `onig-to-js`, `compile` and `oniguruma-parser` don't reach consumers who don't
run it. `oniguruma-parser` becomes a dependency (today it's a devDependency): 664 KB on npm
(0.12.2, pinned exactly: the translator is checked against that version), no dependencies of its
own, against 16.7 MB for fire-opal 2.1.0. Shiki is an optional peer, for `--check` only. As built:
the command is a fourth entry of the one build (`dist/cli.js`), so it shares the engine's and the
grammars' chunks with `core`; the compiler (`src/compile/`) is in its chunk only, which
`test/entries.test.ts` checks.

The same chunk is what a later `fire-opal/compile` entry (grammars compiled at run time) would
export, so 2.2's choice decides its cost too.

## ANSI output: `codeToANSI`

For CLIs and terminals: escape codes from a theme, as `@shikijs/cli`'s `codeToANSI`.

```js
import { codeToANSI, loadLanguages } from "fire-opal/core";
import nord from "@shikijs/themes/nord";

await loadLanguages(["ts"]);
process.stdout.write(codeToANSI(code, "ts", nord));
process.stdout.write(codeToANSI(code, "ts", nord, { colorLevel: 1 })); // 16 colours
```

- Shiki's signature (`code`, `lang`, `theme`, `options`) and option (`colorLevel`: 3 truecolor by
  default, 2 for 256 colours, 1 for 16, 0 for plain text), but synchronous, as Fire Opal's other
  outputs are once the language is loaded, and with the theme as JSON (a highlighter's
  `codeToANSI` would take a name).
- Built on `codeToTokensBase`: no engine change. Tested against @shikijs/cli's output on the corpus,
  byte for byte at every colour level; where it differs (Shiki's token boundaries are finer, see
  [[guides/coming-from-shiki|Coming from Shiki]]), the visible result must be the same. As built:
  byte for byte against @shikijs/cli's own `tokensToANSI` run on Fire Opal's tokens, in every
  Shiki theme at every level, and character for character (the text and the styles in effect)
  against its `codeToANSI` on Shiki's tokens. The colour conversions are ported from `ansis`
  (@shikijs/cli's dependency), so fire-opal gains no dependency.
- In `fire-opal/core`, no entry of its own: it's small, and 2.1 decided small outputs don't get
  entries.

## Cost to current consumers

- **Quartz, syntax-highlighting, every 2.1 consumer**: no change. No export changes behaviour, and
  the rehype plugin's output is checked byte-for-byte against 2.1's on the corpus.
- **Speed**: none expected; neither feature touches the engine. The cold and warm benchmarks gate
  it as in 2.1 (no more than 2% slower).
- **Size**: `fire-opal/core` grows by `codeToANSI`. The compiler is a chunk of its own; measured per
  entry, as in 2.1.

## Work, in order (each a PR)

1. The module format: `GrammarData` plus names and a format version (`GRAMMAR_FORMAT`). As built,
   the generators keep writing `GrammarData` alone, and a test checks that the command compiles
   every grammar of Fire Opal's own to exactly what its generated module has: one format, without
   regenerating 421 modules.
2. Loading a compiled module: `createHighlighter`, `loadLanguage`, `loadLanguages`; includes,
   injections and name replacement; tests with a grammar compiled in the test.
3. The command: `fire-opal compile` (translation, the module, the linear-time warning), its chunk and
   `bin`; a test that compiles a grammar of Fire Opal's own and gets the module the generator writes.
4. `--check`: the scope check against Shiki (an optional peer), with check-local's method.
5. `codeToANSI`, tested against @shikijs/cli.
6. Docs: a guide (your own grammar, end to end) and the reference; a changeset (minor) and release.

## Decisions

- **The compiler is part of fire-opal** (`fire-opal compile`), not a package of its own (December
  2026). A module's format belongs to the engine, so one package means the command always compiles
  for the fire-opal that runs the module; two packages would make a version mismatch, and the
  format-version error, a common failure. The cost is `oniguruma-parser` in every install (about 4%
  of fire-opal's download), never loaded unless the command runs. A later `fire-opal/compile`
  exports the same code, with nothing to move between packages.
- **JSON only in 2.2** (December 2026). Fire Opal keeps every grammar it vendors as JSON (converted
  where upstream has another format), and VS Code extensions mostly ship JSON already. Each other format would be a parser
  as a dependency and tests on real files; plist or YAML can come in a later minor, additively, if
  asked for.
- **An include of a language that isn't loaded: a warning when compiling, silence at run time**
  (December 2026). The command knows which included scopes Fire Opal doesn't have and names them,
  when the grammar's author can act. At run time the include matches nothing, as in vscode-textmate
  and as Fire Opal's own grammars behave (Markdown's fences in languages that aren't loaded): Fire
  Opal has no logger, and a warning from `codeToHtml` would reach every consumer's build output.
  This isn't an unsupported option (those throw): it's valid TextMate behaviour.
