# Shell session

`src/languages/shell-session.ts`, from `prism-shell-session.js` (also `sh-session` and
`shellsession`; no other component changes it, no hook). Token types in Obsidian's order:
`command` (greedy) and `output`. Inside a command: `info` (alias `punctuation`, with `user`,
`punctuation` and `path` inside), `bash` (alias `language-bash`, inside Prism's Bash grammar,
which is our `bash` object: tested in Bash's own suite) and `shell-symbol` (alias `important`).

`command` is the first pattern and the only greedy one, so there is no rematch at this level: it
is searched once over the whole text, and `output` takes the fragments between commands.

## Prism quirks reproduced

- **A command is a line start, an optional prompt, `[$#%]` and whitespace.** The prompt is
  `user@host` (optionally `:path`) or a path starting with `/`, `~` or `.`; each part is one run
  of characters that stops where the next part has to start, so the regex has no choices to go
  back to within a part. The three forms are tried in order (user, path, none), each with its own
  symbol: `~a@b$ x` is a user prompt, `.a@b:$ x` matches nothing (`:` without a path, and the path
  form stops at `@`).
- **The whitespace after the symbol is only a lookahead**; the command needs at least one item
  after it. Every whitespace character except `\r` and `\n` is an item (`[^\\\r\n \t'"<$]` takes
  U+00A0, `\v`, U+2028, …), so `$` followed by a line break is no command, but `$ ` is.
- **`^` (m flag) holds after U+2028 and U+2029**, and the prompt's runs go on over them (the
  host, `:path` and path classes only exclude `\0-\x1F` or `\r\n`): `/a /b$ x` is one
  command from `/a`. A command's items take U+2028 too, so a command line goes on past it; only
  `\r` and `\n` end it (outside strings, heredocs and `\`-continuations).
- **Comments**: `[ \t]#.*$` (m flag) runs to the next line terminator of any kind, U+2028
  included, after which the command goes on (U+2028 is an item). A `#` without a space or tab
  before it is an ordinary character.
- **Strings and heredocs end the command when unclosed**: an item that fails stops the loop,
  and nothing after the loop can make the regex backtrack (no item starts with a quote, `$'` or
  `<<` other than that one), so the command ends just before the unclosed `"`, `'`, `$'` or `<<`.
  In a double-quoted string, `$(` needs a non-empty `…)` and a backtick a non-empty `` `…` ``
  (both may contain `"`); an unclosed one fails the string. `\` at the very end fails it too.
- **Heredocs**: `<<-?\s*(["']?)(\w+)\1\s[\s\S]*?[\r\n]\2` takes the whole word as its tag (a
  shorter one would need its quote or `\s` at a word character), and the body ends at the
  first `\r` or `\n` followed by the tag, with anything after it (`EOFX` closes `EOF`). The
  `\s` after the tag is a single character (`\r` of `\r\n` leaves the `\n` to end the body
  straight away: `$ cat <<EOF\r\nEOF` has a heredoc). `\s*` before the tag crosses line breaks.
- **`\` takes `\r\n` whole** (`\\(?:[^\r]|\r\n?)`), and any other character, `\n` included.
- **`output` is `.(?:.*(?:[\r\n]|.$))*` without the m flag**: from the first character that is
  no line terminator, whole lines ending in `\r` or `\n`, and a last line that ends the fragment.
  A line that ends in U+2028 or U+2029 can't be taken: the match ends at the start of that
  line, and if it is the first line, the match is its first character alone (`ab c` gives
  `a`, `b`, `c`).
- **Inside a command**: `info` is `^[^#$%]+` (the prompt), `user` the `user@host` at its start,
  `punctuation` the first `:`, `path` the rest. `bash` is `(^[$#%]\s*)\S[\s\S]*`: the command
  after the symbol and all whitespace (U+00A0 too); a command that is only whitespace has no
  `bash` token. `shell-symbol` is then the symbol.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); every one caught:

| Bug                                                                     | Caught by                                               |
| ----------------------------------------------------------------------- | ------------------------------------------------------- |
| an empty `$()` accepted in a double-quoted string (escape rule)         | `command[0]`, all token-level random tests              |
| heredoc body searched from the `\s` after the tag (backtracking edge)   | `command[0]`, all token-level random tests              |
| `bash`'s lookbehind `\s*` skips only ASCII whitespace (lookbehind edge) | `bash[0]`, all token-level random tests, real files     |
| a comment runs on over U+2028 (line-terminator rule)                    | `command[0]`, all token-level random tests              |
| `\` before `\r\n` takes the `\r` alone                                  | `command[0]`, all token-level random tests              |
| `output` goes on over a line ending in U+2028                           | `output[0]`, all token-level random tests               |
| the user part takes U+00A0 (`\s` read as ASCII)                         | `command[0]`, `user[0]`, all token-level random tests   |
| the `indexOf("\n")` fast path ignores U+2028                            | `command[0]`, `output[0]`, all token-level random tests |
| the path prompt's run not memoized                                      | growth: `/a ` (17x) and `~/a b ` (16x) repeated         |

## Speed and growth

How the matchers find lines: `command` walks line starts from `from` and stops at the first one
that has a command, and the next search starts after it, so no line is walked twice. `output`
walks lines from its start. In a text whose only line terminator is `\n` (checked once per text,
kept in the text index's memos), both jump with `indexOf("\n")`; otherwise they walk characters,
and `output` looks a line's end up in the text index after 256 characters (a line ending in
U+2028 gives one match per character, each looking for the same end). The scans of a
double-quoted string, a `$'…'` string and a path prompt are memoized (each end doesn't depend on
where the scan started); single quotes, `` ` ``, `)` and heredoc tags are found by
`nextOccurrence`.

Linear here, quadratic in Prism (ms, ours / Prism, best of 3, built package; machine under load,
so single numbers are noisy). These are the growth cases in `test/parity/shell-session.test.ts`:

| Unit repeated | 4k         | 16k          | 64k           |
| ------------- | ---------- | ------------ | ------------- |
| `$ <<A\n`     | 0.8 / 1.5  | 1.8 / 18.3   | 10.1 / 293.6  |
| `$ <<A x\n`   | 0.4 / 1.1  | 2.9 / 14.1   | 6.5 / 206.1   |
| `$ "<<A\n`    | 2.5 / 6.5  | 20.8 / 50.7  | 108.6 / 770.2 |
| `$ "$(\n`     | 1.2 / 4.0  | 3.2 / 56.9   | 21.0 / 688.2  |
| `/a `         | 2.9 / 6.5  | 8.4 / 110.4  | 29.2 / 2210.2 |
| `~/a b `      | 1.6 / 11.5 | 17.8 / 101.9 | 68.9 / 1829.5 |

Probed by hand (units mixing openers: `$ "'\n`, `$ '"\n`, `$ <<A"\n`, `$ $'"\n`, `$ "$'\n`,
`$ "\`\n`, `$ $'\\\n`, `$ a #c `, `/a $ x\n`, `a `, `u@h:x `, …, at 4k, 16k,
64k and 256k): all linear for us; `a `and`aaaa… ` (one output match per character)
are superlinear in Prism only (64k → 256k: ours 24.6 → 80.5 ms, Prism 17.1 → 115.3 ms).

### Known superlinear input (Bash's, inside a command)

`check-language.ts`'s growth search reports one input, ``"`\\\r~/files$`` repeated (ours
12.8x, 125 ms; Prism 26.1x, 630 ms at 16k). The first command swallows the whole text (a
backtick in a string pairs with the next unit's, and `\` + `\r` continues the line), and its
`bash` token is Bash's `` "` `` rematch cascade, documented in `docs/languages/bash.md` (Bash
alone on the same unit: ours 12.3 → 149.5 ms, Prism 34.8 → 838.9 ms for 4k → 16k). Nothing in
shell-session's own matchers is involved.

Under heavy load (load average 20 to 50 during these runs) the growth search also reports
inputs whose 4k and 16k timings are a few milliseconds (`~$ \r\n`, `$ \n`, `\n% "``"$ `,
`u@h:~$ echo hi$1`, `/a b$ `, …). Each of them grows about 4x per 4x at 16k → 64k → 256k when
probed again (for example `$ \n`: 25 → 96 → 428 ms, Prism 14 → 94 → 383 ms; `~$ \r\n`: 52 → 93
→ 280 ms, Prism 23 → 89 → 442 ms), so they are noise, not growth. On one-line inputs such as
`/a b$ ` repeated (a single command whose `bash` token is the whole line) we are about 3x slower
than Prism, all of it in Bash's matchers.

Speed against Prism (`scripts/check-language.ts shell-session`, 151 files, 1.6M characters),
last run:

```
{"language":"shell-session","files":151,"chars":1594625,"coldMs":{"ours":543.3,"prism":351.9},"warmMs":{"ours":54.1,"prism":65.8},"warmRatio":0.82}
```

The runs before it gave warm ratios of 1.35 and (before the `indexOf("\n")` fast path, which
matters because most of the corpus is output and Prism's `^` search is fast there) 1.93; the
machine's load moves these numbers a lot.

## For a reviewer

- Real files: 107 from GitHub (`test/corpus/github.json`), 8 Prism fixtures and 36 local files
  (`test/corpus/shell-session.txt`). No local file is a shell session proper: there are no
  `.sh-session` files on this machine, so the local ones are README/INSTALL/`.md`/`.txt` docs
  from `/nix/store` that contain `$ `/`# ` prompt lines. RosettaCode has no shell sessions.
- `onlyNewlines` keeps its flag in a memo map of the text index (key 0), a use of `memo` for a
  per-text fact rather than per-position scan results.
