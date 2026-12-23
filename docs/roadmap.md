---
title: Roadmap
---

What's planned for Fire Opal after 2.1, in order. Each is a 2.x minor: nothing here changes what
already works.

## Next: 2.2

- **Your own grammars, compiled ahead of time.** Built: `fire-opal compile` turns a
  `.tmLanguage.json` into a module, compiled and checked as Fire Opal's own grammars are; you pass
  the module to `createHighlighter` or `loadLanguages` like a language name (see
  [[guides/your-own-grammar|Your own grammar]]).
- **ANSI output** for CLIs and terminals. Built: `codeToANSI`, @shikijs/cli's escape codes (see
  [[reference/functions#codetoansi|`codeToANSI`]]).

The design: [[internals/api-2.2|the 2.2 proposal]].

## Later

| What                                                     | Why it waits                                                                                                                                                |
| -------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Grammars compiled at run time** (`fire-opal/compile`)  | For grammars that only exist at run time (an editor loading a user's grammar). The same compiler as 2.2's command, in the package, at the cost of its size. |
| **Line state for editors** (`tokenizeLine(line, state)`) | An engine change with a speed risk: measured before it's promised. Needed for CodeMirror and Monaco, and so Obsidian.                                       |
| **A Shiki facade** (Shiki's `import`s, unchanged code)   | Packaging on top of what 2.1 has; worth it once someone wants to drop Fire Opal in for Shiki.                                                               |
| **Shiki transformers and decorations**                   | They reach into Shiki's internals; deciding after the facade has users.                                                                                     |

## Not planned

- **Themes shipped in the package.** `@shikijs/themes` has them; Fire Opal stays grammars only.
- **Grammars under GPL, MPL or no licence.** Fire Opal ships only permissively licensed grammars.

Something you need that isn't here? Say so on the
[issue tracker](https://github.com/quartz-community/fire-opal/issues): it decides what comes first.
