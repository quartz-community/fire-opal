# TOML

`src/languages/toml.ts`: prism-toml.js as Obsidian loads it (`toml`). No other component
modifies it (`dump-grammar.ts toml 3` gives the file's patterns unchanged), it has no hook and no
inside grammars: nine patterns, all top level. `comment`, `table`, `key` and `string` are greedy;
`table` and `key` have a lookbehind and the `m` flag; the first `date` has the `i` flag.

## Prism quirks reproduced

- **Keys and tables take the longest chain.** `table` and `key` share
  KEY = `(?:[\w-]+|'[^'\n\r]*'|"(?:\\.|[^\\"\r\n])*")` and `KEY(?:\s*\.\s*KEY)*` before a
  lookahead (`(?=\s*\])`, `(?=\s*=)`). No backtracking choice helps: a shorter end of a KEY or of
  the chain is followed by a word character, `-`, a quoted body or `\s*\.`, where the lookahead
  fails, and a `\s*` that gives back leaves a space where a KEY, `[` or `.` must be. So the chain
  is computed once (longest) and the lookahead tested at its end. `a.b c = 1` has no key on that
  line start; `[a.]` and `[a b]` are no tables.
- **`\s` crosses lines** around the dots, after `[`/`[[`, after `{`/`,`, and before `]`/`=`:
  `a.\nb\n= 1` is one key, `[\nt\n]` a table; only the `^[\t ]*` before a key or table is blanks.
- **`^` with `m`** holds after U+2028/U+2029 and between `\r` and `\n`; the lookbehind (line
  start, `{` or `,`) has to start at `from` or later.
- **Strings**: `"""` unclosed falls back to `""` (the fourth alternative), `'''` unclosed to
  `''`. A one-line body (`[^'\n\r]`, `[^\\"\r\n]`) takes U+2028/U+2029, but `\\.` takes no
  backslash before any line terminator (U+2028 included). In `"""…"""` a backslash takes any
  next character (`\\[\s\S]`), so `"""a\"""` is `""`, `"a\""`, `"`.
- **Dates back off**: the fraction is all of it or none, and without it the `.` after the
  seconds is a `\b`: `1979-05-27T07:32:00.5x` is the date `1979-05-27T07:32:00`;
  `1979-05-27T07:32:00Zx` has no date at all (the date part alone is followed by `T`, a word
  character), while `1979-05-27 07:32:00x` backs off to `1979-05-27`. `i` without `u`: `t`/`z`
  fold (ASCII only). `[T\s]` takes a line break: `1979-05-27\n07:32:00` is one date.
- **Numbers back off too**: `1.5x`, `1.5e3x` and `1.x` are the number `1` (the `.` is a `\b`);
  `1ex`, `1e+`, `1_` are no number. A sign needs no `\b` before it (`a-1` gives `-1`); a failed
  signed number leaves the digits after the sign to the unsigned alternatives (`-0x1F` is `-` and
  `0x1F`). Based prefixes are lower case only (no `i` flag): `0X1F`, `0O7`, `INF` are no numbers.

## Planted bugs (recipe step 5)

Each planted alone in a copy, the suite run, the file restored with `cp`:

| Bug                                                                       | Caught by                                       |
| ------------------------------------------------------------------------- | ----------------------------------------------- |
| backtracking: no back-off to the integer after a failed fraction (`1.5x`) | `number[0]`, tokens on random input             |
| lookbehind: `key`'s lookbehind (line start, `{`, `,`) at `from - 1`       | `key[0]`, tokens on random input and the corpus |
| escape: `\\.` in `"…"` accepts a backslash before a line terminator       | `key[0]`, `string[0]`, tokens                   |
| case folding: `t` separator in dates rejected                             | `date[0]`, tokens                               |
| line terminator: `'…'` body stops at U+2028/U+2029                        | `string[0]`, tokens                             |
| one memo for both one-line quotes                                         | tokens on random and long random input          |
| `[ \t]*` instead of `\s*` before a chain's dot                            | `key[0]`, tokens                                |
| date: no back-off from a fraction followed by a word character            | `date[0]`, tokens                               |
| `"""` with an empty body not accepted                                     | `string[0]`, tokens                             |
| `.` taken as a number sign                                                | `number[0]`, tokens                             |
| hex prefix `0X` accepted                                                  | `number[0]`, tokens (after adding pieces)       |

The `0X` bug first survived: the pieces had no upper-case prefixes. `0X1F`, `0XF`, `0O7`, `0B1`,
`0x_1`, `1E5`, `INF` and `True` were added; it is caught now.

## Growth

`check-language.ts` growth search: 0 of 626 inputs grow faster than 8x. A hand probe of every
pair and triple of `'''`, `"""`, `'`, `"`, `#`, `\n`, `[`, `{`, `,`, `=`, `a`, `.`, `\\`, ` `,
`1` (3538 units, 4k → 16k characters, tokens compared at 40 repeats and 4k) found no input
growing faster than 7x and no difference from Prism. No superlinear input of ours had to be
fixed: the scans that could repeat are memoized from the start (one-line bodies per quote kind,
`"""` bodies, key chains) or lookups (`#` and quotes by `nextOccurrence`, line ends by
`nextLineEnd`, `'''` by `nextOccurrence`).

Prism is quadratic where ours is linear (16k → 64k characters, best of 3, tokens identical; kept
in `test/parity/toml.test.ts` as growth cases):

| Unit repeated | Ours          | Prism                |
| ------------- | ------------- | -------------------- |
| `'#'`         | 2.5 → 13.3 ms | 98 → 1529 ms (15.5x) |
| `{"#"=`       | 3.6 → 13.6 ms | 24 → 348 ms (14.4x)  |
| `"{a="`       | 2.0 → 10.7 ms | 22 → 345 ms (15.4x)  |
| `'{a='`       | 2.1 → 10.0 ms | 23 → 329 ms (14.6x)  |
| `'''\n[a]"`   | 2.0 → 8.6 ms  | 17 → 270 ms (15.6x)  |
| `\n"#"=`      | 3.2 → 17.4 ms | 12 → 176 ms (14.4x)  |

In each, a greedy key or string swallows a token that ran far (a comment to the end of the line,
another string), and the rematch runs the earlier greedy patterns again from there; each of
those searches is a lookup or a memoized scan in ours. No input was found where ours is
quadratic (no recorded known cases).

## Speed

`check-language.ts toml` (260 corpus files, 715k characters):

```
{"language":"toml","files":260,"chars":715254,"coldMs":{"ours":56,"prism":36},"warmMs":{"ours":31.9,"prism":24.2},"warmRatio":1.32}
```

Within 2x of Prism warm; not profiled further.

## For a reviewer

- `key` scans every position from `from` (it tests `isLineStart` and `{`/`,` at each); `table`
  jumps from line start to line start. Both rely on Prism calling a greedy pattern from
  increasing positions; the probes above found no repeated far scans.
- On some Prism-linear units ours is a few times slower in absolute terms (`'''"` at 64k: ours
  6 ms, Prism 1.1 ms), still linear; the corpus speed is 1.32x.
- The corpus is 260 files from `~/.cargo/registry`, `/nix/store` and `/usr/share` (Cargo,
  pyproject, rustfmt/stylua/selene configs, themes, starship, REUSE, …), at most six per file
  name, deduplicated by content.
