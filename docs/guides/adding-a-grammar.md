---
title: Adding a grammar
---

Fire Opal's languages are TextMate grammars compiled ahead of time: each grammar's Oniguruma
regexes are translated to JavaScript regexes once, when the package is built, and checked against
vscode-textmate. That is what makes the package fast to start and exact, and it's why a grammar
can't (yet) be handed to Fire Opal at run time.

Today a language gets into Fire Opal by being added to the package. This page shows how. At the
end: what's planned for your own grammars.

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

## Your own grammars: the plan

Handing Fire Opal a grammar of your own (a `.tmLanguage.json` for a private DSL, say) needs the
compiler that turns Oniguruma regexes into JavaScript ones, which today runs only when the package
is built. The plan, after 2.1:

1. **A precompile command**: `.tmLanguage.json` in, a module out, compiled and checked as Fire
   Opal's own grammars are. You'd run it at build time and pass the module to `createHighlighter`
   (`langs: [myGrammar]`). Nothing extra at run time.
2. **A runtime entry, `fire-opal/compile`**: the same compiler in the package, for grammars that
   only exist at run time (an editor loading a user's grammar), at the cost of the compiler's size.

Until then, `createHighlighter` refuses a grammar given as JSON rather than ignoring it. If you need
a language now, a pull request adding it (above) is the way; if you need private grammars, say so
on the [issue tracker](https://github.com/quartz-community/fire-opal/issues), which helps decide
what comes first.
