---
title: fire-opal compile
---

```sh
npx fire-opal compile <grammar.tmLanguage.json> --out <module> [options]
```

Compiles a TextMate grammar into a module that `loadLanguages`, `createHighlighter({ langs })`,
`loadLanguage` and the markdown-it plugin's `langs` take. See
[[guides/your-own-grammar|Your own grammar]] for the guide.

## Options

| Option             | What it does                                                                                                       |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ |
| `--out <file>`     | The module to write: `.js` or `.mjs` for JavaScript, `.ts` or `.mts` for TypeScript (typed by `CompiledLanguage`). |
| `--id <id>`        | The language's id. Default: the file's name before `.tmLanguage.json` (or `.json`), lower case.                    |
| `--display <name>` | Its name for people. Default: the grammar's `displayName`, else its `name`.                                        |
| `--alias <name>`   | Another name for it; repeatable. Default: the grammar's `aliases`, if it has them.                                 |
| `--check <file>…`  | Compares every character's scopes with Shiki's on these files (and texts made from them). Needs `shiki` installed. |
| `--no-growth`      | Skips the check that highlighting time grows linearly.                                                             |
| `-h`, `--help`     | The usage.                                                                                                         |
| `-v`, `--version`  | fire-opal's version.                                                                                               |

An id is lower case: letters, digits and `-+#._`, starting with a letter or a digit.

## Exit codes

| Code | When                                                                                                         |
| ---- | ------------------------------------------------------------------------------------------------------------ |
| 0    | The module was written (warnings, if any, are on stderr).                                                    |
| 1    | A regex couldn't be translated (nothing written), the file isn't a grammar, or `--check` found a difference. |
| 2    | The command was used wrongly (an unknown option, no `--out`): the usage follows the error.                   |

## Messages

| Message                                                                                 | What to do                                                                                                                                                          |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `warning: includes source.x, which Fire Opal has no grammar for`                        | Load a language of that scope too (another compiled module), or the include matches nothing.                                                                        |
| `warning: includes source.x#rule: Fire Opal's x grammar can't be included at that rule` | Fire Opal's grammars can be included whole, and at the rules other grammars of theirs include. Include the whole grammar, or ask for the rule on the issue tracker. |
| `warning: highlighting time grows faster than the text on "…" repeated`                 | A regex backtracks on that kind of text: find it and make it match the same without backtracking (or accept slow highlighting of such input).                       |
| `error: N regexes of … couldn't be translated to JavaScript, so nothing was written`    | An Oniguruma feature the translator doesn't know. Please report it, with the grammar.                                                                               |
| `… is a Sublime Text syntax, not a TextMate grammar`                                    | Fire Opal compiles TextMate grammars.                                                                                                                               |
| `… Fire Opal reads grammars as JSON. Convert it first`                                  | Convert the plist, YAML or CSON grammar to `.tmLanguage.json`.                                                                                                      |
| `scopes: DIFFERENT from Shiki's on …`                                                   | Fire Opal highlights the grammar differently from vscode-textmate. Please report it, with the grammar and a text that shows it.                                     |
| `--check needs Shiki`                                                                   | `npm install --save-dev shiki`.                                                                                                                                     |

## The module

A module's default export is a `CompiledLanguage`: plain data, exported by `fire-opal/core` as a
type.

| Field                      | What it is                                                                         |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `fireOpalGrammar`          | The grammar format it was compiled for. A fire-opal that reads another refuses it. |
| `compiledWith`             | The fire-opal version that compiled it.                                            |
| `id`, `aliases`, `display` | Its names.                                                                         |
| `embedded`                 | Fire Opal's languages it includes, loaded with it.                                 |
| `grammar`                  | The grammar in the engine's format.                                                |

Compile the module again after updating fire-opal: loading one of another format throws
(`the language "x" was compiled by fire-opal … for grammar format N`).
