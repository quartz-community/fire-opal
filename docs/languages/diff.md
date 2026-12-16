# Diff

`src/languages/diff.ts`, from `prism-diff.js` (no other component changes it, no hook; Obsidian
loads no plugins, so there is no diff-highlight and no `diff-<language>` highlighting). Token
types in Obsidian's order: `coord` (three patterns), then one block type per line prefix:
`deleted-sign` (`-`), `deleted-arrow` (`<`), `inserted-sign` (`+`), `inserted-arrow` (`>`),
`unchanged` (space), `diff` (`!`). Each block has an inside grammar with `line` (lookbehind) and
`prefix`. No pattern is greedy, so there are no rematches.

## Prism quirks reproduced

- **Aliases as Prism builds them**: `deleted-*` alias `deleted`, `inserted-*` alias `inserted`,
  `diff` alias `bold`, and `unchanged` an empty alias list (renders as none). The `prefix` token
  inside takes the first word of the block's name (`deleted`, `inserted`, `unchanged`, `diff`).
  Prism has six separate inside grammars (same regexes, different `prefix` alias); ours too.
- **`^` with the `m` flag holds after U+2028 and U+2029**, and `.*$` stops there, so a coord
  line can start or end at either (`a --- b` has a coord).
- **`^@@.*@@$` needs four characters**: the closing `@@` has to come after the opening one
  (`@@@` is no coord, `@@@@` is), and it must end the line (`@@ a @@ b` is none).
- **A block line must end with `\r`, `\n` or the end of the fragment**
  (`(?:\r\n?|\n|(?![\s\S]))`): a line ending with U+2028 or U+2029 can neither start a block
  nor continue one, so `-a -b\n` has a block only from `-b`. `\r\n` is taken whole; a lone
  `\r` ends a line as well (`-a\r-b` is one block).
- **Blocks are runs of lines with the same prefix**; `-a\n+b` is two tokens. A block takes its
  last line's break; `(?![\s\S])` holds at the end of the fragment (the text between tokens), so
  a block's last line may also end where a later token starts.
- **`line` is everything after a line's first character, with its line break**
  (`(.)(?=[\s\S]).*(?:\r\n?|\n)?`): a line of just the prefix followed by `\n` gives a `line`
  token of `\n` alone; a prefix at the very end of the block (nothing after it) is only a
  `prefix`. The lookbehind character skips line terminators, as `.` does.
- **`coord` comes first**: `---`/`+++` lines and lines starting with a digit are coords even in
  the middle of a block, so they cut it (`-a\n--- b\n-c` is a block, a coord, a block).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); every one caught:

| Bug                                                                       | Caught by                                                         |
| ------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| `@@.*@@` accepts three characters (`@@@`: backtracking of `.*` into `@@`) | `coord[1]`, random input (both kinds), long input                 |
| `line`'s lookahead `(?=[\s\S])` dropped (a lookbehind edge)               | every `… > line[0]`, random input (both kinds), long input        |
| a block line may end with U+2028 (line-terminator rule)                   | every block matcher, random input (both kinds), long input        |
| `\r\n?` takes `\r` alone (`\r\n` split)                                   | every block matcher, random input (both kinds), long input, files |
| the index table walk skips a terminator at `from` (long texts only)       | long random input, real files                                     |
| the short-text scan skips a terminator at `from`                          | every top-level matcher, random input                             |
| the jump to a rare first character lands on it, not before it             | `coord[1]`, the arrow and `diff` blocks, all token-level tests    |
| a look-ahead for every first character (`indexOf` per digit) per search   | growth: `--- a\n` and `1\n` repeated (quadratic)                  |

## Speed and growth

How the matchers find lines: each pattern is anchored with `^` (m flag), so a candidate is a line
start whose first character fits. In a long text the matcher walks the text index's table of
line terminators (one step per line, no character scan), in a short one it scans. For the
prefixes that seldom occur (`@`, `<`, `>`, `!`) it first looks up the next occurrence of that
character and starts from just before it (no occurrence: no match, no walk). This is only done
for a pattern's own first character: Prism searches the rest of a fragment again after every
match, and the match holds that character, so no lookup runs past the next match. An earlier
version looked ahead for every first character of a pattern (`^\d`'s ten digits, `***`/`---`/
`+++`'s three) with `indexOf`, and was quadratic on `1\n` and `--- a\n` repeated (one of the ten
digits, or `*`, never occurs, so each search ran to the end); `test/parity/diff.test.ts` keeps
those inputs (and four others) as growth cases.

`scripts/growth.ts`: 0 of 474 inputs grow faster than 8x for 4x the text. No pattern is greedy,
so there is no rematch cascade to probe; by hand (ms, ours / Prism, best of 3, at 16k and 64k
characters) everything grows about 4x for 4x the text, Prism included:

| Unit repeated            | 16k       | 64k         |
| ------------------------ | --------- | ----------- |
| `1\n`                    | 3.9 / 2.1 | 10.6 / 6.7  |
| `--- a\n`-like (`---\n`) | 1.6 / 0.7 | 5.4 / 3.6   |
| `@@ @@\n`                | 1.6 / 0.5 | 5.8 / 1.9   |
| `-a -b\n`                | 1.9 / 1.1 | 8.6 / 11.7  |
| all six blocks           | 2.7 / 1.5 | 15.1 / 21.4 |
| `\n` alone               | 0.5 / 0.0 | 2.3 / 0.1   |

Texts with no token at all (only line breaks) are where Prism's regexes are much faster (a
failed `^` search is nearly free for irregexp; ours builds the line table and walks it once per
pattern): linear, a few milliseconds at 64k.

Speed against Prism (`scripts/check-language.ts diff`, 183 files, 434k characters):

```
{"language":"diff","files":183,"chars":433983,"coldMs":{"ours":19.3,"prism":12.3},"warmMs":{"ours":6.3,"prism":4.3},"warmRatio":1.46}
```

## For a reviewer

- The corpus is 183 patches from `/nix/store` (nixpkgs patch files: unified diffs, `git
format-patch` mails, a few context diffs from gettext's gnulib), plus three from local
  repositories. Only one has `\r\n` line ends, and none is a normal (`<`/`>`) diff: those
  branches are covered by the fuzz pieces, not by real files.
- The line walk reads `TextIndex.lineEnds` directly (`indexOf(root).lineEnds`, built by
  `nextLineEnd`) instead of a binary search per line: no shared file changed.
