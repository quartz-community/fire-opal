---
title: Performance
---

## Cold starts

Shiki starts by loading Oniguruma (WebAssembly) and compiling a grammar's regexes; Fire Opal's
regexes are JavaScript regexes, compiled by the engine only when it first tries one. Importing the
package takes about 10 ms and loads no grammar.

Import, load and first highlight of 4,000 characters of real code, against Shiki 4.7 (Oniguruma),
best of 5 fresh processes, in milliseconds (`scripts/textmate/cold.ts --main`):

| Language   | Fire Opal | Shiki |
| ---------- | --------- | ----- |
| JavaScript | 35        | 206   |
| TypeScript | 42        | 235   |
| Python     | 16        | 98    |
| Rust       | 12        | 80    |
| C++        | 110       | 356   |
| HTML       | 46        | 266   |
| Markdown   | 16        | 81    |

That matters for command-line tools, serverless functions, static site builds of a few pages and
pages that highlight in the browser.

## Warm

With a grammar's regexes compiled, Fire Opal is a median 4.2 times as fast as Shiki over its
grammars (`scripts/textmate/check-grammars.ts`). `codeToHtml` writes the string directly, about 1.6
times as fast as building hast and serializing it.

## Linear time

Highlighting time grows linearly with the text, for every grammar, one long line included
(`scripts/textmate/growth.ts` checks each):

- what a rule's patterns found on a line is used again further on it, as Oniguruma's scanner does,
  so a line isn't searched to its end again for each token;
- lines over 3,000 characters are matched in windows (a regex sees 300 characters back and 3,000
  ahead);
- grammar regexes that backtrack catastrophically are replaced by equivalent ones (the same
  matches and captures);
- which injections apply to a scope stack is worked out from its parent's, so deep nesting stays
  linear.

So minified files, generated data and hostile input can't make the highlighter run for minutes.

## Loading

`loadLanguages` imports a grammar's module (its rules as a string, parsed when first needed) and
those of the languages it embeds. Load what a page or a build needs rather than everything: all
390 languages take about 2 seconds. In a browser bundle each grammar is a chunk of its own.

## Highlighters

[[reference/highlighter|Highlighter instances]] share grammar data and compiled regexes: a second
instance costs only linking its grammars, and two used in turn are about 5% slower than one.
