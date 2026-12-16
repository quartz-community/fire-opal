# Bash

`src/languages/bash.ts`: prism-bash.js as Obsidian loads it. Other components don't modify it
(the effective grammar from `scripts/dump-grammar.ts bash 3` matches the file). Prism also knows
it as `sh` and `shell`. It has no hook.

## Structure

The grammar is recursive, and our objects are shared the same way Prism's are:

- `string[0]` (heredoc) and `string[2]` (double-quoted) use the same inside grammar
  (`insideString`): `bash` (the command after a heredoc's tag, which is Bash again), `environment`,
  `variable` and `entity`.
- `variable` is one array, shared by Bash and `insideString`. Its `[1]` (command substitution)
  holds its own delimiter pattern and then Bash's own pattern objects for every type except
  `shebang` and `variable`. This means `$x` inside `$(…)` gets no `variable` token, which is
  what Prism does too.
- `string[4]`'s `entity` is the same pattern as `insideString`'s.

The suite walks into every inside grammar once and stops at Bash itself. The shared patterns
are tested on each path where the walk first reaches them, so some show up twice (for example
`boolean[0]` and `string[0] > variable[1] > boolean[0]`).

## Prism quirks reproduced

- `function-name[0]`'s lookahead `(?:\s*\(?:\s*\))?\s*\{` contains `\(?:`, which is an
  optional `(` followed by a literal colon, not a group. So `function f() {` is not matched by
  `[0]`; `[1]` (`f() {`) gets it. `function f(:) {` does match `[0]`.
- Heredocs: the lookbehind group holds `<<-?\s*`, so the token starts at the tag. The closing
  tag needs no word boundary after it (`EOFX` closes `EOF`). `\r\n`, `\n` and `\r` all end a
  line, but U+2028/U+2029 don't. `<<<word` (a herestring) is never a heredoc, because the
  character before `<<` must not be `<`.
- Double-quoted strings: the lookbehind is a non-backslash character followed by an even run of
  backslashes. A quote that comes after an even run of backslashes starting at the beginning of
  the text gets no string. Inside the string, each character allows at most one alternative
  (`\\.`, `$(…)`, a `$` that isn't followed by `(`, a backtick pair, or anything else), so the
  loop never backtracks. The string ends at the first `"` the loop reaches. `"$()"` and ` "`" ``
  get stuck and produce no string.
- Number (`(^|\s)(?:[1-9]\d*|0)(?:[.,]\d+)?\b`): `1.5a` backtracks to `1`, because `\b` holds
  before the `.`. `05` gets nothing.
- `function`, `keyword`, `builtin` and `boolean` have no `\b`. They need the lookbehind
  `(^|[\s;|&]|[<>]\()` and the lookahead `(?=$|[)\s;|&])`, where `$` means the end of the text
  (no `m` flag). The alternatives are tried in order with the lookahead: `apt` fails before `-`
  and lets `apt-cache` try.
- Arithmetic `(^\$\(\([\s\S]+)\)\)` takes the last `))` (greedy `[\s\S]+`). The outer
  `\$?\(\([\s\S]+?\)\)` takes the first `))` after at least one character.
- Inside a command substitution, `^\$\(|^`|\)$|`$` only matches at the very start or end of
  the token text.

## Planted bugs

Each bug was planted alone, the suite was run, and the file was restored:

| Bug                                                                                      | Caught by                                                      |
| ---------------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| number: no backtracking to the integer when `\b` fails after the fraction (backtracking) | `number[0]`, random tokens, corpus                             |
| double-quoted string: lookbehind character allowed before `from` (lookbehind edge)       | `string[2]` (both paths), random tokens, corpus                |
| double-quoted string: `\` consumes only itself (escape rule)                             | `string[2]` (both paths), random tokens, corpus                |
| heredoc: `\r` alone no longer ends a line before the tag (line terminator)               | `string[0]`, `string[1]` (both paths), random tokens           |
| command words: the first word that is a prefix wins, without trying a longer one         | `function[0]`, `keyword[0]`, `builtin[0]` (both paths), tokens |
| entity: `O?` before octal digits dropped (escape rule)                                   | `entity[0]` (both paths), random tokens                        |
| ANSI-C string: `\` followed by a newline treated as unfinished (escape rule)             | `string[4]` (both paths), random tokens                        |

A later review planted nine more bugs. Six were caught. Three survived, and pieces now catch
them: each one gave tokens that differ from Prism's, so none of them is equivalent.

| Bug                                                                                         | Pieces added                                   | Caught by                                    |
| ------------------------------------------------------------------------------------------- | ---------------------------------------------- | -------------------------------------------- |
| quoted heredoc: the tag's closing quote may differ from its opening one (`\2` ignored)      | `<<"EOF' x\nEOF`, `<<'A" \nA`, `<<"A'\n`, …    | `string[1]` (both paths), random tokens      |
| arithmetic number: the exponent takes `+` as well as `-`                                    | `1e+5`, `$((1e+5))`, `((2E+3))`, `E+5`, …      | `number[0]` in arithmetic, random tokens     |
| heredoc: the `\s*` before the tag skips only ASCII space, tab, `\n` and `\r` (no U+00A0, …) | `<<` then U+00A0, U+2028, `\v`, `\f` or U+FEFF | `string[0]`, `string[1]` (all paths), tokens |

One more plant survived, and it is equivalent to the original code. Returning `i + 2` for a `\`
that is the last character of a double-quoted string ends the scan on the next step anyway.

The suite has no case-folding plant, because no Bash pattern has the `i` flag.

## Growth

These inputs are linear for us but quadratic for Prism (4k → 16k characters). They are in
`test/parity/bash.test.ts` at 16k → 64k:

| Input     | Ours                | Prism                   |
| --------- | ------------------- | ----------------------- |
| `<<A\n`   | 0.5 → 2.3 ms (4.5x) | 2.3 → 37.1 ms (16.2x)   |
| `<<A x\n` | 1.3 → 1.8 ms        | 2.0 → 18.7 ms (9.2x)    |
| `"$(`     | 0.8 → 1.9 ms        | 5.9 → 92.7 ms (15.7x)   |
| `$(`      | 0.5 → 1.8 ms (4.0x) | 5.0 → 75.8 ms (15.2x)   |
| `${`      | 0.4 → 1.6 ms (4.3x) | 3.7 → 55.3 ms (15.1x)   |
| `((`      | 0.3 → 1.2 ms (3.9x) | 1.8 → 27.1 ms (14.8x)   |
| `fn-a-`   | 0.4 → 0.9 ms        | 18.7 → 287.2 ms (15.3x) |

We stay linear on these for four reasons:

- A heredoc's close is found by a lookup of `\nTAG` / `\rTAG`, using the per-tag occurrence
  table of `textindex.ts`.
- `$(…)`, a nested `(…)` and backticks find their closer by lookup.
- Unclosed `${` and `((` stop the search, because no later one can close.
- `[\w-]+(?=\s*\(\s*\)\s*\{)` checks its lookahead once per run.

The scans of a double-quoted string, an ANSI-C string and a command substitution are memoized.
Each one's end doesn't depend on where it started.

### Known superlinear inputs (Prism's rematch cascade)

`scripts/growth.ts bash 8 400` reports three inputs, and Prism is worse on every one (times at
16k characters):

| Input              | Ours          | Prism         |
| ------------------ | ------------- | ------------- |
| `` "` ``           | 15.9x, 19.7 s | 31.0x, 36.7 s |
| `$'` ``            | 15.8x, 4.0 s  | 55.2x, 70.4 s |
| `"$ --opt=val\'x'` | 15.8x, 0.49 s | 34.4x, 1.34 s |

``"`a`` behaves the same way (ours 0.23 → 3.8 s, Prism 0.29 → 8.6 s; 16.5x against 29.9x).

All four come from Prism's algorithm, not from a matcher. We counted the matcher calls (for
`` "` `` at 2k/4k/8k characters: about 166k/666k/2.66M calls of the substitution's delimiter
pattern). The calls grow quadratically, and each call scans only a short way. Here is what
happens with `` "` ``:

1. A greedy command substitution `` `"` `` starts in the gap between two strings and swallows
   the next string.
2. The string is found again two characters later and swallows the next one, and so on to the
   end of the text.
3. Every new token's inside (a string's or a substitution's) is tokenized again.

The next gap starts the same cascade again, which makes the whole run quadratic. Our engine
reproduces Prism's steps one for one, so it does the same work, minus the regex
backtracking. A single-pass stage that reproduces the cascade's result would fix this, as for
JSON's `/*/*"a`. We left that out of scope.

The same cascade happens between the two kinds of quotes: a `'` in the gap between two
double-quoted strings starts a single-quoted string that swallows the next one, and so on. The
mismatched-quote heredoc pieces (`<<"EOF' x\nEOF`, `<<'A" \nA`, `<<'EOF"`) brought it into
`check-language.ts`'s growth search, but the `<<` plays no part. Times are 4k → 16k
characters, ours on the built package:

| Input       | Ours                 | Prism                 |
| ----------- | -------------------- | --------------------- |
| `"a' `      | 86 → 1446 ms (16.8x) | 184 → 7000 ms (38.0x) |
| `'a" `      | 89 → 1439 ms (16.2x) | 187 → 6738 ms (36.0x) |
| `"EOF' x\n` | 14 → 224 ms (16.0x)  | 26 → 927 ms (35.7x)   |
| `<<'EOF"`   | 32 → 496 ms (15.5x)  | 124 → 6403 ms (51.6x) |

From 1k to 2k to 4k characters of `"a' `, the calls of each type before `string` (shebang
through parameter, which are tried again after each swallow) grow from 5k to 21k to 83k. Each
doubling multiplies them by 4, and every other type stays linear (166, 333, 666).

## Speed

From `scripts/check-language.ts bash` (220 corpus files, 1.25M characters):

```
{"language":"bash","files":220,"chars":1248224,"coldMs":{"ours":158.4,"prism":136.7},"warmMs":{"ours":113.2,"prism":112.8},"warmRatio":1}
```

## For a reviewer

- `afterDelimiter` (the `(^|[\s;|&]|[<>]\()` lookbehind) and `number` try every position. That
  is the same work the regex does, and it is not optimized further. The corpus speed is at
  parity with Prism.
- On a long text, `heredocEnd` builds one occurrence table for each distinct tag. A text with
  many distinct unclosed tags costs O(tags × n). Prism costs at least that much on such a
  text.
- The corpus is 220 local files (`/nix/store` and `~/Repos`), deduplicated by content and by
  file name. On another machine, the files that are missing are skipped.
