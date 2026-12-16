# Git

`src/languages/git.ts`, from `prism-git.js` (no other component changes it, no hook). Git's
output and commit messages, not a programming language. Token types in Obsidian's order:
`comment`, `deleted`, `inserted`, `string`, `command` (inside: `parameter`), `coord`,
`commit-sha1`. No aliases. No pattern is greedy, so there are no rematches: each pattern runs
once over the text between the tokens found before it.

## Prism quirks reproduced

- **Every pattern but `string` is anchored with `^` and the `m` flag**, so a token can start at a
  fragment's start (after a string token) as well as after `\n`, `\r`, U+2028 or U+2029: in
  `"a"# b` the `# b` is no comment (`comment` runs before `string`), but in `"a"@@ x @@` the coord
  pass sees the fragment `@@ x @@`, which starts a "line".
- **`deleted` takes a hyphen-minus or an en dash** (`^[-–].*`): lines starting with `–` (git's
  documentation has them) are `deleted`.
- **`command` is the whole line** (`^.*\$ git .*$`): from the line start to its end, wherever
  `$ git ` is on it (`user@host:~$ git log` is one token; `$git ` and `$ git` at a line's end are
  none). The first `.*` backtracks to the line's last `$ git `, which ends at the same place.
- **`parameter`** (`\s--?\w+`, inside a command) needs whitespace (any `\s`: tab, U+00A0) before
  the dash and a word character after one or two dashes: `---x` is none, ` - -x` gives ` -x`,
  `--` alone is none, `--é` is none (`\w` is ASCII).
- **`coord`** needs at least four characters (`@@@` is none, `@@@@` is one) and must end the line.
- **`commit-sha1`** is exactly `commit ` and 40 word characters ending the line: 39 or 41 are none,
  as is a 40-character hash followed by `é`.
- **Strings** (`("|')(?:\\.|(?!\1)[^\\\r\n])*\1`) stop at `\r` or `\n` but run through U+2028 and
  U+2029 (the class excludes only `\r` and `\n`), while an escape (`\\.`) can't take a line
  terminator, U+2028 included: `"\` + U+2028 + `"` is no string, `"a` + U+2028 + `b"` is one. An
  escaped quote can't close the string (no backtracking can make it), so the first unescaped quote
  of the same kind is the end. A quote whose string doesn't close is skipped, and the next quote
  (of either kind, escaped or not) is tried: `\'` makes `'` start a string.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                      | Caught by                                                                                         |
| ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------- |
| `coord` accepts three characters (`@@@`: backtracking of `.*` into `@@`) | `coord[0]`, random input (all three kinds)                                                        |
| `parameter`'s `\s` may lie before `from` (its lookbehind-like edge)      | `command[0] > parameter[0]`                                                                       |
| an escape may take U+2028 (escape rule: `.` is no line terminator)       | `string[0]`, random input (all three kinds)                                                       |
| a string stops at U+2028 (line-terminator rule: only `\r`, `\n` end it)  | `string[0]`, random input (all three kinds)                                                       |
| `commit-sha1` accepts more than 40 word characters                       | `commit-sha1[0]`, random input (all three kinds)                                                  |
| `deleted` without the en dash                                            | `deleted[0]`, random input (all three kinds), real files                                          |
| one memo for both quote kinds (long texts only)                          | random input with other whitespace, long random input                                             |
| a string end past the fragment accepted (whole-text memo mapping)        | random input with other whitespace, long random input                                             |
| the string scans memoized per fragment instead of on the whole text      | growth tests (`\'"a"` and `\"'a'` repeated: quadratic)                                            |
| `command`'s scan back to the line start not stopped at `from`            | not caught: equivalent (`from` is a line start, so a terminator or the text's start is before it) |

There is no case folding (no `i` flag) and no lookbehind group in this grammar; the edges planted
instead are `parameter`'s leading `\s` and `^`/`$` at line terminators.

## Speed and growth

The line patterns find their candidates through their first characters (`#`, `-`/`–`, `+`,
`$ git `, `@@`, `commit `) by lookup in the text index (`nextOccurrence`); an occurrence that is
not at a line start, or a line that doesn't fit, sends the search to the next line
(`nextLineEnd`), so each search visits a line at most once, and each search ends where its match
ends (the next search starts after it).

Strings: a quote whose string doesn't close scans to the line's end, and so does the next quote's
scan; in Prism this is quadratic in two ways: within one search (`\'` repeated: every `'` starts a
scan to the line's end) and across searches (`\'"a"` repeated: the `'` fails, the `"a"` after it
matches, and the next search, on the fragment after that string, scans from the next `'` to the
line's end again). Ours memoizes the body scan per quote kind on the whole text (`located`), and
maps the result back to the fragment (an end past the fragment is no match). With the memo per
fragment, the second kind stayed quadratic (the growth tests fail).

By hand (ms, ours / Prism, best of 3):

| Unit repeated (one line) | 16k       | 64k         | 256k        |
| ------------------------ | --------- | ----------- | ----------- |
| `\'`                     | 8.6 / 154 | 32.6 / 2479 | 147 / 40459 |
| `\'"a"`                  | 11.9 / 81 | 28.7 / 1423 | 116 / 20486 |
| `\"'a'`                  | 4.5 / 77  | 22.9 / 1236 | 100 / 19486 |
| `"'` (unclosed)          | 2.8 / 2.1 | 9.0 / 1.8   | 39.6 / 19.3 |
| `"'"' x'`                | 1.3 / 0.4 | 6.2 / 1.8   | 34.8 / 16.4 |

The first three are quadratic in Prism and linear here (`test/parity/git.test.ts` keeps them, and
`"'`, as growth cases). On inputs where both are linear, Prism's regexes are 2x to 4x faster on
these synthetic strings; on real files the ratio is 1.26 (below). Other probes (`$ git` lines,
strings before `$ git`, `commit`/`@@` lines that fail, `a-b--c`, a quote before a backslash and a
line break) grow about 4x for 4x the text in both. `scripts/growth.ts`: 0 of 494 inputs grow
faster than 8x.

Speed against Prism (`scripts/check-language.ts git`, 269 files):

```
{"language":"git","files":269,"chars":968259,"coldMs":{"ours":29.6,"prism":17.9},"warmMs":{"ours":8.6,"prism":6.8},"warmRatio":1.26}
```

## For a reviewer

- Real git text is thin: no RosettaCode, 26 `COMMIT_EDITMSG` files from GitHub, Prism's
  fixtures. `test/corpus/git.txt` adds 108 `COMMIT_EDITMSG` files from local repositories (most
  written with `-m`, so few have the `#` template comments, and none has a `git commit -v` diff),
  90 `git format-patch` patches from `/nix/store` (diff lines, `From <sha>` headers, `@@` hunks)
  and 40 of git's own documentation pages (`.adoc`, with `$ git …` transcripts). Local
  `COMMIT_EDITMSG` files change as those repositories are committed to (parity holds for any text).
- No `commit <sha>` line of real `git log` output is in the corpus (format-patch has `From <sha>`);
  `commit-sha1` is covered by the fuzz pieces.
