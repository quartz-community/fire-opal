---
title: Your own grammar
---

A language Fire Opal doesn't have (a private DSL, a project's config format, a grammar under a
licence Fire Opal can't ship) can still be highlighted: compile its TextMate grammar with
`fire-opal compile`, then load the module it writes as you'd load a language by name.

## Compile it

```sh
npx fire-opal compile mylang.tmLanguage.json --out src/mylang.js
```

```text
mylang (source.mylang): 42 rules, 57 regexes → src/mylang.js
```

The command translates the grammar's Oniguruma regexes to JavaScript ones, as Fire Opal does for
its own grammars when the package is built, and writes a module of plain data: nothing extra runs
when it's loaded, and any bundler takes it. `--out` ending in `.ts` or `.mts` writes TypeScript,
typed by fire-opal's `CompiledLanguage`.

The language's id is the file's name (`mylang`), its other names the grammar's `aliases`, its name
for people the grammar's `displayName`. `--id`, `--alias` (repeatable) and `--display` set them.

The grammar must be JSON (`.tmLanguage.json`, as VS Code extensions ship them). A plist, YAML or
CSON grammar has the same keys: convert it to JSON first. Sublime Text's `.sublime-syntax` is
another format, not a TextMate grammar.

## Load it

The module goes wherever a language name goes:

```js title="highlight.mjs"
import { codeToHtml, createHighlighter, loadLanguages } from "fire-opal/core";
import githubDark from "@shikijs/themes/github-dark";
import mylang from "./mylang.js";

// the module-level functions (and the rehype plugin, which uses them)
await loadLanguages([mylang]);
codeToHtml("let x = 1", { lang: "mylang", theme: githubDark });

// or a highlighter of its own (and the markdown-it plugin's `langs`)
const hl = await createHighlighter({ langs: ["ts", mylang], themes: [githubDark] });
hl.codeToHtml("let x = 1", { lang: "mylang", theme: "github-dark" });
```

- **Its names come first** in the set it's loaded into. A module whose id or alias is one of Fire
  Opal's (`json`, say) is that language there; a grammar of the same scope replaces Fire Opal's for
  the languages that include it too. Other highlighters, and the module-level functions if you
  loaded it into a highlighter, keep Fire Opal's.
- **Languages it includes**: a grammar that includes another (`source.css`, `text.html.basic`)
  gets Fire Opal's grammar for that scope, loaded with the module. For a scope Fire Opal has no
  grammar for, the command warns; the include matches nothing unless you load a language of that
  scope too (another compiled module, say), as in VS Code.
- **After updating fire-opal, compile it again.** The module records the grammar format it was
  compiled for, and a fire-opal that reads another format refuses it, saying so. The format
  changes only in a minor release, listed in the changelog.

## What the command checks

| Check                                                      | When                   | If it fails                                    |
| ---------------------------------------------------------- | ---------------------- | ---------------------------------------------- |
| Every regex translated to JavaScript                       | always                 | an error naming each regex; nothing is written |
| Includes of other grammars resolve                         | always                 | a warning for each that matches nothing        |
| Highlighting time grows with the text, not faster          | unless `--no-growth`   | a warning naming the text that's slow          |
| Every character's scopes equal Shiki's on the same grammar | with `--check <files>` | the first differences, and exit code 1         |

```sh
npx fire-opal compile mylang.tmLanguage.json --out src/mylang.js --check examples/*.mylang
```

```text
mylang (source.mylang): 42 rules, 57 regexes → src/mylang.js
scopes: the same as Shiki's on 18204 of 18204 characters (52 texts)
```

- **The scope check** compares the files you give, texts made from their lines and random input
  made from the grammar's own literals, character by character, with Shiki running the same grammar
  (vscode-textmate and Oniguruma, as VS Code does). It needs Shiki: `npm install --save-dev shiki`.
  The languages your grammar includes are Fire Opal's on one side and Shiki's on the other, so a
  difference inside one of them can be theirs.
- **The growth check** highlights texts made to be slow (a token repeated, brackets nested, a
  string left open, the grammar's own literals repeated) at 4,000 to 64,000 characters, and warns
  when the time grows much faster than the text: a regex that backtracks. It catches clear cases,
  not every one. Fire Opal rewrites such regexes in its own grammars by hand; in yours it only
  warns: the grammar highlights as it would in VS Code, just slowly on input like that.
- **A regex it can't translate** is one of Oniguruma's features the translator doesn't know
  (conditionals like `(?(1)a|b)`, callouts, `\X`). Every regex of Fire Opal's 421 grammars
  translates, so this is rare: please report it on the
  [issue tracker](https://github.com/quartz-community/fire-opal/issues), with the grammar.

## Command reference

See [[reference/cli|`fire-opal compile`]] for every option, the exit codes and the messages.
