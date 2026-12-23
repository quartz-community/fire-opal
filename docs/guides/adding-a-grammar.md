---
title: Adding a grammar
---

Fire Opal's languages are TextMate grammars compiled ahead of time: each grammar's Oniguruma
regexes are translated to JavaScript regexes once, when the package is built, and checked against
vscode-textmate. That is what makes the package fast to start and exact.

This page shows how a language gets into Fire Opal itself, for everyone. For a grammar only your
project needs, see [[guides/your-own-grammar|Your own grammar]]: `fire-opal compile` compiles it
the same way, for you.

## Where grammars come from

| Origin                        | Where                                               | Licence                                                         |
| ----------------------------- | --------------------------------------------------- | --------------------------------------------------------------- |
| Shiki's grammars              | `@shikijs/langs` (a pinned devDependency)           | each upstream's; GPL, MPL and unlicensed ones are never shipped |
| Fire Opal's own               | `src/textmate/grammars-src/<id>.tmLanguage.json`    | MIT                                                             |
| Vendored third-party grammars | `src/textmate/grammars-vendor/<id>.tmLanguage.json` | permissive (MIT, Apache-2.0, BSD, ISC, …), pinned               |

A grammar in `grammars-src` or `grammars-vendor` replaces Shiki's of the same id. The file name is
the language's id; the grammar's own `scopeName` is used as it is.

## Adding one

1. **Find or write the grammar.** A grammar under a permissive licence goes in `grammars-vendor/`,
   as upstream has it at a pinned commit (plist, YAML and CSON converted to JSON, nothing else
   changed). One written for Fire Opal goes in `grammars-src/`.
2. **Record where it came from** in that directory's `licenses.json`:

   ```json title="src/textmate/grammars-vendor/licenses.json"
   {
     "mylang": {
       "license": "MIT",
       "copyright": ["Copyright (c) 2024 Someone"],
       "repository": "https://github.com/someone/mylang-grammar",
       "source": "https://github.com/someone/mylang-grammar/blob/<commit>/syntaxes/mylang.tmLanguage.json",
       "commit": "<commit>",
       "display": "MyLang",
       "aliases": ["ml"]
     }
   }
   ```

   `LICENSE-THIRD-PARTY.md` is generated from these records; a licence that isn't a standard one
   needs its full text (`licenseText`).

3. **Compile it**: `npx tsx scripts/textmate/gen-local.ts mylang` writes
   `src/textmate/grammars/mylang.ts`, its manifest entry and the licences; then
   `npx tsx scripts/textmate/gen-fences.ts` updates the Markdown fence names.
4. **Check it**:
   - `npx tsx scripts/textmate/check-local.ts mylang` compares Fire Opal's scopes with
     vscode-textmate's on the same grammar, for every character of real code and fuzz input.
     Add real files for the language to the corpus (see [[internals/corpus|the corpus]]).
   - `npx tsx scripts/textmate/growth.ts mylang` checks that highlighting time grows linearly.
     A regex that backtracks catastrophically gets an equivalent replacement in
     `scripts/textmate/regex-patches.ts` (the same matches and captures).
5. **Open a pull request** on [quartz-community/fire-opal](https://github.com/quartz-community/fire-opal),
   with where the grammar comes from and what the checks say.

A language Shiki adds reaches Fire Opal when `@shikijs/langs` is updated and its grammars
regenerated (`npx tsx scripts/textmate/gen-grammar.ts`), if its licence allows.

## Your own grammar instead

A language you need only in your project doesn't have to be in Fire Opal: compile its grammar
with `fire-opal compile` and load the module (see [[guides/your-own-grammar|Your own grammar]]).
Adding it to Fire Opal is for languages others will want too.
