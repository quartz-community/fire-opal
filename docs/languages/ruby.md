# ruby

`src/languages/ruby.ts` is prism-ruby.js as Obsidian loads it. It extends clike, replaces
`comment`, `class-name`, `keyword`, `operator` and `punctuation`, deletes clike's `function` and
`string`, and inserts `double-colon` (before `operator`), `regex-literal`, `variable`, `symbol`
and `method-definition` (before `keyword`), `string-literal` and `command-literal` (before
`string`), and `builtin` and `constant` (before `number`). No other component modifies it, and it
has no hook. The effective grammar (`scripts/dump-grammar.ts ruby 3`) is the same as prismjs
1.30.0's file. Prism knows it as `ruby` and `rb`.

## Reused from clike

`boolean[0]` and `number[0]` are clike's patterns (`extend` copies them, the regexes are the same),
and `class-name`'s inside `punctuation` (`[.\\]`) has clike's regex, so `ruby.ts` uses
`clikeMatchers` for them. Ruby's inside grammars are its own objects (prism-ruby.js builds them),
so there is no shared grammar to check. The `interpolation` pattern is one object in Prism (in
every string, command and regex literal and the unquoted heredoc); `ruby.ts` shares one
`Pattern` the same way, and its `content` holds Ruby again (`content.inside = ruby`). No other
file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`comment`** (`#.*|^=begin\s[\s\S]*?^=end`, `m` flag, greedy): a `#` anywhere is a comment to
  the end of the line, until a greedy literal that starts before it swallows it (`"a#b"` is a
  string; in `"#{}"` the string fails, so `#{}"` is a comment). `=begin` has to be
  at a line start and followed by one whitespace character (a line break counts, so `=begin\n=end`
  is a comment); it closes at the first `=end` at a line start, whatever follows (`=endx`). An
  unclosed `=begin` is no comment (`=` and the keyword `begin`).
- **Percent literals** (`%`, `%q %Q %w %W %i %I %s`, `%x`, `%r`): the delimiter is any character
  but an ASCII letter or digit, whitespace (`\s`, U+00A0 too), `{`, `(`, `[`, `<` and `=`; `_`, `)`, `]`, `}`, `>`, quotes and non-ASCII characters are delimiters.
  `%=x=` is no literal (`%=` is an operator). Brackets nest one level only: `%(a(b)c)` is one
  literal, `%(a(b(c)))` none. A backslash takes the next character.
- **A backslash as the delimiter** (`%\a\`): `(?!\1)[^\\]` takes everything but a backslash and
  `\\[\s\S]` a backslash and any character, so the loop runs to the end of the text and gives back
  units until a backslash is next. The literal ends after the _last_ backslash pair in the rest of
  the text (or at the end, if the text ends with an unpaired backslash), not at the next
  backslash. `backslashDelimitedEnd` computes this from the last run of backslashes.
- `%r…` takes up to six flags `[egimnosux]` and nothing has to follow them.
- **Quoted strings and backtick commands**: a `#{` takes everything up to the next `}`
  (at least one character: line breaks and quotes too), so `"#{"x"}"` is one string and so is
  `"a #{` … `}"` across lines. `#{}` fails the string. A bare CR or LF fails it; U+2028 doesn't. A
  backslash takes the next character, `\r\n` as one. Single-quoted strings have interpolation
  tokens too.
- **Heredocs** (`i` flag): the name is matched without ASCII case and as a prefix, after spaces
  and tabs, at any line start (with or without `-`/`~`): `<<EOS` is closed by `  eosX`, and the
  token ends after `eos` (the `X` is left: a constant). `<<A\nA`
  closes at once. Each line has to end with a CR or LF: the line that holds a U+2028 or U+2029
  (or the text's last line) is the last one tried. `<< EOS`, `<<1` and `<<é` are no heredocs.
  The quoted form (`<<'A'`) has no interpolation tokens. The `delimiter` inside matches the opening
  (`^<<[-~]?[a-z_]\w*`) and the word that ends the token (`\b[a-z_]\w*$`: the closing name,
  which always follows blanks or a line break).
- **`class-name`**: after `class`/`module` and whitespace, or `catch`, whitespace and `(`, a run of
  `[\w.\\]` (`class << self` has none). Otherwise a whole word starting with `[A-Z_]` (no `i`
  flag) followed by `.new` (spaces and line breaks allowed around the `.`; `new\b`, so `.newx` is
  not one). The pattern is not greedy: a token in between cuts it.
- **`regex-literal[1]`** (`/…/`, greedy): needs, after its flags and any whitespace, the end of
  the text or one of `\r \n , . ; } ) #`; a CR or LF inside the whitespace is enough (`\s*` gives
  it back). Flags given back leave a flag letter next, which never satisfies it, so `/a/b` and
  `/a/gimnosuxe` (seven flag letters) are no regexes. A class `[…]` needs a character and runs to
  the first `]` (it may hold `/` and `[`); a backslash before a line terminator, a bare CR or LF
  and an unclosed class fail it. U+2028 is fine in the body.
- **`variable`**: `[@$]+` then a name, so `@$x` and `@@b` are one variable and `$1` none. A `?`
  or `!` right after the name is taken.
- **`symbol[0]`**: a `:` not after a `:` (so `a::b` is no symbol), then a quoted name (`\\.`:
  a backslash before a line terminator fails it), a name with an optional `?`/`!`, a run of
  non-ASCII non-space characters, or `$` and any character but a line terminator (`:$:`).
- **`symbol[1]`**: hash keys (`{a: 1}`, `(b:`, `, c:`, a key at a line start) need `:` after the
  name but not `::`; only spaces and tabs between the opener and the name (U+00A0 is not one).
- **`method-definition`**: `def`, whitespace, a word and optionally `.` and a word (whitespace
  allowed around the `.`). Inside, the last word is the `function`, a leading `self` the keyword,
  another leading word a `class-name` (`def Foo.bar`). `define` is no definition (`\s+`).
- `keyword` has `defined` and `define_method` after `def`: `define_method` is one keyword, and in
  `defined?` the `?` is an operator. `builtin` comes before `constant`: `Array` is a builtin,
  `ABC?` a constant (with the `?`), `Abc` neither.
- **`operator`**: `..`/`...`, `&.`, `===`, `<=>`, `=>`, `=~`, `!~`, `~`, the doubled ones with an
  optional `=` (`**=`, `<<=`, `||=`), single ones with an optional `=`, `?` and `:`. A single `.`
  is punctuation; `::` is `double-colon` (alias `punctuation`).
- **Interpolation inside literals** (`((?:^|[^\\])(?:\\{2})*)#\{(?:[^{}]|\{[^{}]*\})*\}`): an even
  run of backslashes before `#{` (counted to the start of the token's text), one level of braces
  inside. `content` (`^(#\{)[\s\S]+(?=\}$)`) is Ruby again; `#{}` has no content, only delimiters.

## Planted bugs

Each bug was planted alone in a copy of `ruby.ts`, the suite (`test/parity/ruby.test.ts`) run,
and the file restored from the copy (`cp`). The first five were planted before the greedy
matchers got their memoized searches, then again (with the lookbehind bug in both `/…/` and `:`
symbols) on the final file:

| Bug                                                                               | Caught by                                                     |
| --------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| regex lookahead: no CR/LF given back from the whitespace (backtracking)           | `regex-literal[1]`, random tokens, real files                 |
| `/…/`: the lookbehind character may lie before `from` (lookbehind edge)           | `regex-literal[1]`, random tokens                             |
| `:` symbol: the lookbehind character may lie before `from` (lookbehind edge)      | `symbol[0]`, random tokens                                    |
| quoted string: `\` + `\r\n` taken as two characters (escape rule)                 | `string-literal[1]`, random tokens                            |
| heredoc name compared with case (case folding), short-text path                   | `string-literal[2]`, `[3]`, random, real files                |
| heredoc name compared with case (case folding), indexed path (texts of 256+)      | random tokens (long and short), real files                    |
| heredoc chain not broken by U+2028 (line terminator), short path and indexed path | `string-literal[2]`, `[3]`, long random tokens                |
| heredoc: a tab before the closing name not skipped                                | `string-literal[2]`, random tokens                            |
| backslash delimiter: an even last run ends one character later                    | `string-literal[0]`, random tokens                            |
| percent brackets nest deeper than one level                                       | `string-literal[0]`, `command-literal[0]`                     |
| `=` accepted as a percent delimiter                                               | `string-literal[0]`, `command-literal[0]`, `regex-literal[0]` |
| `%r` takes seven flags                                                            | `regex-literal[0]`, random tokens                             |
| interpolation: an odd run of one backslash accepted                               | every `interpolation[0]`                                      |
| symbol `$.` takes a line terminator                                               | `symbol[0]`, random tokens                                    |
| regex class `[]` accepted (empty)                                                 | `regex-literal[1]`, random tokens                             |
| hash key: `a::` accepted                                                          | `symbol[1]`, random tokens                                    |
| hash key: any `\s` between opener and name                                        | `symbol[1]`, random tokens with other whitespace              |
| hash key search: the opener at the search's own start skipped                     | `symbol[1]`, random tokens                                    |

All were caught on the first run. Two coverage gaps showed up before that, through `MIN_HITS`:
`content[0]` (a text that is exactly `#{…}`) and the method definition's `keyword[0]` (`^self\b`)
matched too rarely; more pieces of those shapes fixed it.

**Memo names** (review): a memo is per text and name, and it only records and is read after 64
steps of one scan in a text of 256 characters or more. Two searches sharing a name read each
other's results where their keys coincide. Two such plants passed the whole suite at first: the
unquoted and quoted heredoc searches sharing a name (both step over the same `<<` positions; `<< `
70 times, `<<A\nA\n`, `<< ` 70 times, `<<'B'\nB\n` made the last heredoc a quoted string) and
the `%x` search taking the percent-string search's name (every `%x` is a `%`: `%x ` 100 times,
`%x(a)`). Bracket kinds, delimiters and quotes sharing a name were caught only by the long random
test. "Ruby: memoized searches" now covers each of them directly: a seeded mix of failing units
(`% `, `%x `, `<< `, `"\n`, `/\n`, `:\n`, …) repeated 20–140 times between matching constructs;
every failing unit 70 times before every pair of constructs; and an unclosed scan of one kind
followed by a closed one of another over the same 140-character stretch.

| Plant (memo name shared)                                   | Caught by "memoized searches"         |
| ---------------------------------------------------------- | ------------------------------------- |
| unquoted and quoted heredoc searches                       | failing unit before each construct    |
| `%x` search and percent-string search                      | seeded mix, failing unit before each  |
| bracketed percent scans of all bracket kinds               | unclosed scan, then another kind's    |
| delimited percent scans of all delimiters                  | unclosed scan, then another kind's    |
| quoted-string body scans of `"`, `'` and `` ` ``           | unclosed scan, then another kind's    |
| `/…/` class stopping at U+2028 (not a name; same tests)    | seeded mix, failing unit before each  |
| backtick search and quoted-string search (`` ` `` vs `"'`) | equivalent: not caught, cannot differ |

The last is equivalent: `firstMatch` reads and records only positions after its 64th step, and
each of those is one past a candidate of its own needles (`q + 1`). A position one past a `` ` ``
is never one past a `"` or `'`, so the two searches never share a key. (The heredoc pair and the
`%`/`%x` pair do share keys: their needles occur at the same positions.)

## Growth

Fixed (ours linear, Prism quadratic; `test/parity/ruby.test.ts`, "grows linearly"), times at 16k
and 64k characters:

| Unit repeated | Ours          | Prism         | Fix                                                    |
| ------------- | ------------- | ------------- | ------------------------------------------------------ |
| `<<A\n`       | 7.6 → 15.7 ms | 61 → 984 ms   | closing lines looked up (see below)                    |
| `<<'A'\n`     | 3.5 → 16.0 ms | 45 → 687 ms   | same                                                   |
| `<<A\n"`      | 3.2 → 14.9 ms | 46 → 700 ms   | same                                                   |
| `"#{`         | 1.5 → 6.2 ms  | 43 → 699 ms   | `#{`'s `}` by lookup; string bodies memoized per quote |
| `/[`          | 3.6 → 17.9 ms | 80 → 1,244 ms | the class's `]` (or line end) by lookup; body memoized |
| `=begin\n`    | 1.9 → 6.1 ms  | 3.8 → 56 ms   | the next `=end` at a line start memoized               |

- **Heredocs with different names**: a per-name memo didn't help when every opener has its own
  name (`<<A0\n<<A1\n…`: 18 ms at 4k, 236 ms at 16k; Prism 2.9 and 31 ms). In a long text, the
  closing lines are now indexed once per name length (`closingLines`: by the lower-cased first
  `length` word characters of each line after a CR or LF), and a heredoc looks its name up and
  takes the first line at or after its body's start, if no U+2028/U+2029 comes before it: 1.6,
  1.8 and 5.5 ms at 4k, 16k and 64k. Each distinct name length costs one pass over the text.
- **Repeated searches** of the greedy patterns (Prism searches again after each match and in
  each rematch): `:"/` repeated took 605 ms at 16k (Prism 143 ms), every search stepping over the
  same failing `/` candidates. The greedy literal, regex and symbol patterns now memoize where the
  first match from a position is (`firstMatch`, and the hash-key search): 12.5 → 48 → 304 ms at
  4k, 16k and 64k (Prism 9.5 → 143 → 2,575 ms). What remains above linear there (6.4x from 16k to
  64k) is the engine walking the token list in Prism's rematches (`matchGrammar` is 61% of the
  profile), as Prism does.

**Prism's own rematch cascades** (recorded, not fixed; tokens checked in "Prism's rematch
cascades"): units that mix openers of two greedy literal kinds, each match swallowing the next
unit's token of the other kind, so that every rematch reaches into the unit after. Prism is
about cubic on them, ours (the same algorithm in the engine) about 20x per 4x:

| Unit repeated | Ours, 4k → 16k | Prism, 4k → 16k |
| ------------- | -------------- | --------------- |
| `` `" ``      | 208 → 4,856 ms | 555 → 26,894 ms |
| `%\|"`        | 91 → 1,830 ms  | 151 → 6,729 ms  |
| `%I:"a\nb"`   | 40 → 657 ms    | 71 → 2,645 ms   |

A search over pairs of openers (`"`, `'`, `` ` ``, `%(`, `%|`, `%q[`, `%r{`, `%x<`, `#`,
`=begin`, heredocs, `/`, `/[`, `:"`, `{a`, `#{`, `}`, …, alone and with a space or a letter
between) found 40 such units, all mixes of `` ` ``, `"`, `'`, `%|`/`%`, `:"`: ours 15–26x and
0.5–5 s at 16k, Prism 38–49x and 2.3–30 s. The profile is the engine (`matchGrammar`) and the
garbage collector; the matchers are below 15%. `scripts/check-language.ts` reports one of them,
`%I:"a\nb"` (REVIEW).

An independent review measured more cascades at 4k → 16k (unloaded): `%|'` ours 26.8x (75 →
2,016 ms) against Prism 44.6x (157 → 6,989 ms); `` `" `` 24.3x against 41.6x; `%!'` 21.8x against
40.3x; `%r|"` 21.4x against 51.7x; ` ```' ` 18.9x against 39.3x: all mixes of greedy openers, ours
below Prism in growth and time. Units that looked fast-growing at 4k → 16k (`{é:`, `%("`, `/["`,
`("a\":`) are linear from 16k to 256k (`{é:` 5.2 → 22.2 → 102.8 ms). Unclosed constructs
repeated (`%r{`, `%x(`, `'#{`, `` `#{ ``, `"\`, `:"\`, `/\`, `%w[`, `=begin`, `<<~A\n`, `<<A\r\n`,
`<<A\n<<B\n`, `"#{a`, `%[#{`) and nesting (`((((`, `%((`, `#{#{`, `"#{"#{`) grow 1–5x.

## Speed

`scripts/check-language.ts ruby`, 290 files, 2.16 M characters: warm 130.8 ms against Prism's
88.3 ms (1.48x), cold 183 ms against 113.6 ms.

## For the reviewer

- `closingLines` keeps its index in module state (the last long text it was asked about and its
  tables), not in `core/textindex.ts`'s per-tokenize cache, so that no shared file changes. It is
  a pure function of the text, so a stale entry can't give a wrong result; it holds one text
  until another long text with a heredoc comes.
- `backslashDelimitedEnd` uses `lastIndexOf("\\")` on each `%\` it tries (not memoized); every
  such literal but the last in a text matches, and the match runs to the last backslash pair.
- The rematch cascades above are superlinear in ours too; only the engine could change that.
