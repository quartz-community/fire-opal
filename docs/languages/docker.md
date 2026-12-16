# Docker

`src/languages/docker.ts`: prism-docker.js as Obsidian loads it (`docker`, alias `dockerfile`).
No other component modifies it (`dump-grammar.ts docker 3` gives the file's patterns unchanged),
it has no hook and uses no other language. Two top-level patterns, both greedy with a lookbehind:
`instruction` (`im`) and `comment` (`m`). An instruction's text is tokenized with `options`
(greedy, `i`, its own inside grammar), four `keyword` patterns (all greedy, the first three `i`),
`comment` (the top-level pattern object again), `string` (greedy), `variable` and `operator`.
`options > string[0]` is the same pattern object as the instruction's `string`.

## Prism quirks reproduced

- **The building blocks have no backtracking choices that matter.** prism-docker.js builds its
  patterns from SBS = `\\[\r\n](?:\s|\\[\r\n]|#.*(?!.))*(?![\s#]|\\[\r\n])` (a line
  continuation), SP = `(?:[ \t]+(?![ \t])(?:SBS)?|SBS)`, STR (a quoted string) and
  OPT = `--[\w-]+=(?:STR|(?!["'])(?:[^\s\\]|\\.)+)`. The negative lookaheads make `[ \t]+` and
  SBS's loop atomic; SP's only other choice (without the SBS) leaves a `\` where every pattern
  needs `--`, `\w`, `CMD`/`NONE`, `AS` or `[^ \t\\]`; a shorter OPT value leaves SP at a character
  it can't start with; fewer `(?:OPT SP)*` iterations leave a `--` where `CMD|NONE` or `(?!--)`
  must hold. So each piece is computed once, longest, and what follows is tested at its end.
- **`^` without `m`** in `options` and `keyword`: those match only with `from` 0 (the start of the
  instruction's text); `^(?:ONBUILD SP)?` is tried with `ONBUILD` first, then without
  (`ONBUILD --x=1 y` has options `--x=1`: `\w+` is `ONBUILD` itself).
- **An instruction's lines**: the body `(?:\\.|[^\r\n\\])*` takes U+2028/U+2029 (only `\r`/`\n`
  end it), but `\\.` takes no backslash before any line terminator, and `\\$` (`m`) holds before
  U+2028 too. After `\` at a line end, `(?:\s|#.*$)*` skips blanks, line breaks and `#` comments
  anywhere (not only at line starts); its `(?![\s#])` then always holds.
- **`(?=\s)` after the instruction word**: `RUN` at the end of the text or before a non-space is
  no instruction; U+00A0 or `\v` after it is enough. Case-insensitive, ASCII only.
- **`FROM … AS` needs no `\b`** after `AS` (`FROM a ASX` has the keyword `AS`), while
  `HEALTHCHECK … CMD|NONE` does. `[^ \t\\]+` before `AS` takes line breaks and quotes.
- **Strings**: `\\(?:\r\n|[\s\S])` takes `\r\n` as one escape; an unescaped `\r` or `\n` ends
  the string unclosed (U+2028 doesn't). `${…}` stops at `{`, `}`, quotes and `\`.

## Planted bugs (recipe step 5)

Each planted alone in a copy, the suite run, the file restored with `cp`
(`--reporter=verbose`, failing tests listed):

| Bug                                                                    | Caught by                                                            |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------- |
| backtracking: `HEALTHCHECK` without the `(?:OPT SP)*` before `CMD`     | `keyword[0]`, tokens on random input, long input, corpus             |
| lookbehind: `comment`'s `^[ \t]*` allowed to start before `from`       | `comment[0]`, `instruction > comment[0]`                             |
| escape: `\\.` in a bare option value takes a line terminator           | `options[0]`, `options > string[1]`, tokens                          |
| case folding: `AS` matched in upper case only                          | `keyword[1]`, tokens (and the corpus)                                |
| line terminator: instruction body stops at U+2028/U+2029               | `instruction[0]`, tokens                                             |
| one memo for both quote kinds                                          | tokens on random and long random input                               |
| SP without its SBS after blanks                                        | `options[0]`, `keyword[0]`, `keyword[1]`, `keyword[2]`, tokens       |
| `\\(?:\r\n\|…)` taking only the `\r`                                   | `string[0]` (both), `options[0]`, tokens                             |
| no retry without `ONBUILD SP` in `^(?:ONBUILD SP)?`                    | `options[0]`, tokens                                                 |
| `(?=\s)` tested as `[ \t]`                                             | `instruction[0]`, tokens                                             |
| `${…}` body takes `\`                                                  | `variable[0]`, tokens                                                |
| SBS loop without nested `\\[\r\n]`                                     | `options[0]`, `keyword[0]`, tokens                                   |
| `FROM` without `(?!--)`                                                | `keyword[1]`, tokens                                                 |
| `${…}` body takes `'`                                                  | `variable[0]`, tokens                                                |
| case folding with Unicode `toLowerCase` (U+212A to `k`, U+0130 to `i`) | `instruction[0]`, `options[0]`, `keyword[0]` to `keyword[2]`, tokens |

All but the last two were caught with the first set of pieces. A review found those two
surviving: no piece had an apostrophe inside `${`, and none had a non-ASCII letter that Unicode
lowercases onto an ASCII one (`WOR\u212ADIR`, `ENTRYPO\u0130NT` are plain text in Prism, since
`/i` without `u` folds ASCII only). Pieces `${a'}`, `${'}`, `${a'b}` and instruction words with
U+212A or U+0130 in place of `K`/`I` (`HEALTHCHECK`, `ONBUILD`, `WORKDIR`, `ENTRYPOINT`,
`MAINTAINER`, `STOPSIGNAL`) now catch both. `CMD`, `NONE` and `AS` have no `k` or `i`, so no
other non-ASCII character can fold onto them under `toLowerCase` (U+017F folds only to itself).

## Growth

- `check-language.ts` growth search: 0 of 586 inputs grow faster than 8x. With the review's
  pieces (601 inputs), one run flagged `"'\\\nENV\n"` repeated (ours 9.0x, 7 ms at ~16k):
  timer noise at that size; rechecked at 16k/64k/256k it is linear (ours 29.9/26.4/86.0 ms,
  Prism 14.8/11.7/115.6 ms, best of three).
- Hand probe 1: every unit of one to three of 22 atoms (`"`, `'`, `#`, `\n`, `\\`, `\\\n`,
  `RUN `, ` `, `$`, `${`, `--a=`, `=`, `FROM `, `HEALTHCHECK `, `a`, `\r`, U+2028, `\t`, ` #`,
  `\\\n#`, `--a="`, `AS`), alone and after `RUN ` / `\nRUN ` (32,922 units): tokens equal to
  Prism's at ~600 characters for all; 15 above 7x from 4k to 16k
  characters, all at 3 to 15 ms (timer noise at that size). The worst five rechecked at 16k/64k/256k are linear and as fast as Prism
  (`"\nRUN \n \""`: ours 1.5/6.8/30.7 ms, Prism 0.9/4.0/32.1 ms).
- Hand probe 2, inside one long instruction (`RUN \\\n` and then the unit repeated, each unit
  ending in a continuation, `\\\n` or ` \\\n#`), atoms as above plus `\\\r\n`, `\\ `, `\r\n`,
  `--a='`, `$a`, `${a}`, `"a"` (49,334 units, strings across continuation lines, comments
  swallowed by strings, unclosed quotes of both kinds): no difference from Prism, none above 7x.

String bodies are memoized per quote kind (`docker-double`, `docker-single`); comment starts and
line ends are lookups (`nextOccurrence`, `nextLineEnd`). No growth case was found, so
`docker.test.ts` has no `growth()` block.

## Speed

`check-language.ts`: 99 files, 66,117 characters: cold ours 8.9 ms, Prism 6.9 ms; warm ours 1.5 ms,
Prism 1 ms (ratio 1.49).

## For a reviewer

- The argument that SP, SBS and OPT are atomic (top of `docker.ts`) is what lets every pattern
  be computed forwards without backtracking; the planted SP/SBS bugs and the matcher tests
  (texts starting with whole instructions) cover it.
- The corpus (99 Dockerfiles from `/nix/store` and `~`) has no `ONBUILD` and 2 `HEALTHCHECK`
  lines (36 `FROM … AS`, 33 instructions with `--` options): `ONBUILD` and `HEALTHCHECK` are
  covered by the pieces and the matcher tests only.
