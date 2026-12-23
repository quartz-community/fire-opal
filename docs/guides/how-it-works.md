---
title: How it works
---

TextMate grammars, the grammars of VS Code and Shiki, are lists of regular expressions in
Oniguruma's dialect, with rules for how one match opens or closes a region (a string, a comment, an
embedded language) and which scopes (`string.quoted.double.ts`) each piece gets. A theme maps scopes
to colours. Shiki runs them with vscode-textmate and Oniguruma, compiled to WebAssembly, or with a
JavaScript engine that translates the regexes when they are loaded.

Fire Opal does the translating ahead of time and runs the grammars itself.

## Compiled ahead of time

When the package is built, each grammar's regexes are translated from Oniguruma's dialect into
JavaScript's (Oniguruma's syntax read by the parser of Shiki's own JavaScript engine): atomic groups
and possessive repeats, scoped flags, POSIX brackets, `\h`, `\R`, subexpression calls, absent
repeaters, `\G`, `\A`, `\K`, back references from a rule's end to its begin, and the rest. The few
constructs JavaScript can't express exactly are listed in
[`onig-to-js.ts`](https://github.com/quartz-community/fire-opal/blob/main/scripts/textmate/onig-to-js.ts);
the exactness checks below show where they matter. Grammar regexes that backtrack catastrophically
are replaced by equivalent ones (the same matches and captures). Each grammar becomes a module of its own, holding its rules as a string
that is parsed when highlighting first needs it.

## Run as vscode-textmate runs them

The engine follows vscode-textmate's rules: line by line; at each position the current rule's end,
then its patterns in order (the leftmost match wins, then the first pattern), then injections;
begin/end and begin/while rules on a stack; captures with their own scopes or patterns; includes of
other grammars and their rules; vscode-textmate's guards against rules that match without advancing.

Each regex is only tried where it can match (by the characters at and around the position, and the
characters the rest of the line must contain), and compiled the first time it is tried. A list of
keywords (`\b(?:if|else|…)\b`) isn't a regex at all: the word at the position is looked up. What a
rule's patterns found on a line is used again further on it, as Oniguruma's scanner does, so a
line isn't searched to its end for every token.

## Checked against Shiki

Exactness is checked, not assumed: for each of Shiki's grammars, the scope stack of every
non-space character is compared with Shiki's on real code (thousands of files, see
[[internals/corpus|the corpus]]) and seeded fuzz input. 243 of 245 of Shiki's grammars are exact
(December 2026); Fire Opal's own and vendored grammars are compared with vscode-textmate on the same
grammar.

## Where it isn't Shiki

- Oniguruma gives up a search past its backtracking limit, and Shiki then leaves the rest of that
  line unscoped; Fire Opal's regexes still match there. Real code doesn't reach the limit, but
  random text can: CSS (94% of its fuzz characters exact) and GDScript (96%) differ on long runs of
  letters without spaces.
- Lines over 3,000 characters are matched in windows (a regex sees 300 characters back and 3,000
  ahead), so a construct a regex only recognises by looking further than that can be scoped
  differently there.

The engine's own notes are at the top of
[`src/textmate/engine.ts`](https://github.com/quartz-community/fire-opal/blob/main/src/textmate/engine.ts).
