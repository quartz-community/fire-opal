# haskell

`src/languages/haskell.ts`: prism-haskell.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts haskell 3`) is prismjs
1.30.0's file. Prism knows it as `haskell` and `hs`. It requires no other language; its inside
grammars (`import-statement`, `hvariable`, `constant`) are its own. Greedy: `string` and
`operator[0]` (infix names in backticks). No shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- `comment` (`(^|[^SYM])(?:--(?:(?=.)[^SYM].*|$)|\{-[\s\S]*?-\})`, `m`, lookbehind; SYM is
  `-!#$%*+=?&@|~.:<>^\/`):
  - A `--` needs a line start (`^` with `m`: also after `\r`, U+2028, U+2029, and at a
    fragment's start, i.e. right after a token) or a character before it that is no symbol. So
    `+--` and `x---` have no comment, `x--y` has one (from `--`).
  - After `--` comes a character that is neither a symbol nor a line terminator (`.*` then runs
    to the line end), or the line's end (`$`: the comment is just `--`). `---`, `-->` and `--|`
    are no comments (the `|` of Haddock's `-- |` needs the space), so Haddock's `---` rulers are
    operators.
  - `{-` is closed by the first `-}` after it: `{-}` is no comment, `{--}` is; nesting is not
    understood (`{- {- -} -}` ends at the first `-}`). Unclosed, it is nothing and the search
    moves on.
- `char` (alias `string`): `'` one character `'` (a line break too, not `\` or `'`), or `'\`
  escape `'`. Escapes: `[abfnrtv\\"'&]`, `^` then `[A-Z@[\]^_]` (not `\`), the ASCII names
  (`SO` is tried before `SOH`; the regex backtracks to `SOH` when no `'` follows `SO`), `\d+`,
  `o[0-7]+`, `x[0-9a-fA-F]+`. At most one alternative can be followed by the `'`, so the order
  doesn't decide.
- `string` (greedy): `"(?:[^\\"]|\\(?:\S|\s+\\))*"`. Line breaks are fine inside. A `\` before
  whitespace needs a gap: the spaces then a `\` (`"a\   \b"`, `"a\⏎ \b"`); otherwise the string
  fails there (`"a\ x"` is no string, and the search moves to the next `"`). No unit boundary is
  followed by an unescaped `"` but the last, so the scan has no choices: memoized per position
  (`haskell-string`), on the text a fragment is part of.
- `keyword`, `builtin`: whole words (`\b` both sides; `in` fails at `infixl` and `infixl`
  matches). `'` is no word character, so `x'do` holds the keyword `do`.
- `import-statement` (`m`, lookbehind `^[\t ]*`): `import` at a line start after tabs and spaces
  only, `\s+` (any JavaScript whitespace, U+00A0 and line breaks included), optional
  `qualified\s+`, a module name `[A-Z][\w']*(?:\.[A-Z][\w']*)*` (a `.` not followed by an upper-case
  letter ends it), optional `\s+as\s+Name`, optional `\s+hiding\b`. No `\b` after `import`, `as`
  or `qualified`: each needs whitespace after it. `import qualified x` and `importA` are no
  imports. The inside keywords `as|hiding|import|qualified` are whole words, so `import A'as`
  highlights `as` inside the module name (after the `'`).
- `number` (`i`): `\b(?:\d+(?:\.\d+)?(?:e[+-]?\d+)?|0o[0-7]+|0x[0-9a-f]+)\b`. The closing `\b`
  backtracks: `1.5x` gives `1` (the fraction is given back; `1|.` is a boundary), `1.5e` gives
  `1`, `1e+` gives nothing at `1` (`1|e` is no boundary), `0x1F` comes from the hex branch after
  the decimal one fails at `0|x`, `0X`, `0O` and `E` fold (ASCII only), `0o8` and `12ab` give
  nothing (and nothing inside the word).
- `operator`:
  - `[0]` (greedy) `` `(?:[A-Z][\w']*\.)*[_a-z][\w']*` ``: each part is forced (no `.` or backtick
    in `[\w']`), so a qualified infix ending in an upper-case name (`` `M.` ``, `` `Foo` ``) is none.
  - `[1]` `(\s)\.(?=\s)`: composition, a `.` between whitespace. A lone `.` elsewhere is
    punctuation (`punctuation` comes last).
  - `[2]`: a run of symbols that doesn't start with `.`, or a `.` followed by at least one symbol
    (`..`, `.+`).
- `hvariable` `\b(?:[A-Z][\w']*\.)*[_a-z][\w']*` and `constant` `\b(?:[A-Z][\w']*\.)*[A-Z][\w']*`
  (both with `punctuation: /\./` inside):
  - Giving back a part of the chain leaves an upper-case letter where `[_a-z]` is needed, so
    `hvariable` matches only after the whole chain (`Data.Map.insert`); `Data.Map` is no hvariable
    at any start. `constant` takes the whole chain and an upper-case name after it, or gives the
    last part back: `M.A.` is the constant `M.A` and the punctuation `.`, `M.1` the constant `M`.
  - `'` is no word character, so a `\b` holds after a `'`: in `A'b` the `b` is an hvariable (the
    chain from `A` fails, the search goes on inside the name).
  - A pattern that isn't greedy sees the text between tokens: in `A'do.B` the keyword `do` cuts
    the chain, and the fragment ends inside it (the chain stops at the last part that starts in
    the fragment).

## Planted bugs

Each bug was planted alone in a copy of `haskell.ts`, the suite (`test/parity/haskell.test.ts`)
run, and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                           | Caught by                                                 |
| ----------------------------------------------------------------------------- | --------------------------------------------------------- |
| number: fraction kept when no `\b` follows it (`1.5x` → `1.5`; backtracking)  | `number[0]`, random tokens (all kinds, `hs` alias)        |
| comment: lookbehind character allowed before `from` (lookbehind edge)         | `comment[0]` only (see below)                             |
| string: `\` + spaces without the gap's `\` continues the string (escape rule) | `string[0]`, random tokens (all kinds)                    |
| comment: `--` before U+2028/U+2029 not the line's end (line-terminator rule)  | random tokens with other whitespace, long random input    |
| comment: line start only after LF (`^` with `m` after `\r`, U+2028)           | `comment[0]`                                              |
| number: `0X` not folded to `0x` (case folding)                                | `number[0]`, random tokens (all kinds)                    |
| constant: keeps the chain's last `.` instead of giving the part back          | `constant[0]`, random tokens, real files                  |
| char: `'\^\'` accepted (`\` is not in `[A-Z@[\]^_]`)                          | `char[0]`, random tokens (all kinds)                      |
| one memo name for strings and chains                                          | random tokens (after adding long-chain pieces; see below) |
| chain clipped at a fragment's end instead of stopping at the last part in it  | random tokens, real files                                 |
| hvariable: no name after a `'` inside a failed chain (`A'b`)                  | `hvariable[0]`, random tokens, real files                 |
| chain walked in the whole text from the start (`LOCAL_PARTS = 0`)             | growth: names cut by char literals (16x for 4x the text)  |
| chain memoized per fragment, not on the whole text                            | growth: chains with primed names (21x for 4x the text)    |
| string scan not memoized (`stringEnd` memo handle → `() => undefined`)        | growth: unclosed strings with escaped quotes (see below)  |

The comment lookbehind bug only shows in the matcher comparison: `comment` isn't greedy, so the
engine calls it from the start of a fragment, where `from - 1` is outside the fragment anyway.
It is still the regex's behaviour with `lastIndex`, so the matcher keeps it.

The unmemoized string scan survived the first review: no growth case had many unclosed strings
(`"{-` and `"--x\n{-` pair their quotes up), so it was only quadratic, never wrong. The growth case
`"\` (every quote but the first escaped) catches it now.

The shared memo survived at first: memoized scans record only after 64 steps, and no piece made
a chain of more than 64 parts after an unclosed string. The pieces now have long chains
(`"A.".repeat(70) + "b"`, `"M.".repeat(70)`, `"A'b.".repeat(70)`, `'"' + "Q.".repeat(40)`), and it
is caught.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) first reported two inputs, both
ours only (Prism linear): `T'` (11.5x) and `A'1'` (15x). Char literals (`'T'`, `'1'`) cut the long
name into one-letter fragments, and the chain walk, memoized on the whole text, scanned the rest
of the name in the whole text from each fragment. The chain is now walked in the fragment for its
first 64 parts and only then memoized on the whole text (`chainEnd`). Final run: 0 of 680.

Probed by hand (units mixing openers of different kinds: string, char, block and line comment,
backtick, chains; repeated to 4k / 16k / 64k characters, tokens compared with Prism's at 1, 2, 3,
7 and 300 repetitions: all identical). Where Prism is quadratic and ours linear, the unit is in
`test/parity/haskell.test.ts` (`growth`). Times in ms (ours from source via tsx, best of three):

| Unit          | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| ------------- | -------------------- | ------------------- |
| `A.A.`        | 7.8 / 124.9 / 1940.0 | 1.1 / 2.1 / 10.4    |
| `A'b.`        | 3.9 / 62.8 / 924.2   | 8.8 / 33.6 / 132.3  |
| `A.A'b.`      | 5.0 / 75.9 / 1280.1  | 4.7 / 18.4 / 79.8   |
| `"{-`         | 2.4 / 18.5 / 292.7   | 2.2 / 2.2 / 10.6    |
| `{-"`         | 1.2 / 17.5 / 313.9   | 0.5 / 2.2 / 12.1    |
| `{-'`         | 1.2 / 17.7 / 309.9   | 0.7 / 2.8 / 13.0    |
| `'{-`         | 1.4 / 19.9 / 293.3   | 0.7 / 2.8 / 13.7    |
| `'a'{-`       | 1.7 / 10.8 / 151.2   | 1.5 / 2.3 / 10.5    |
| `{-"'`        | 1.0 / 8.2 / 117.6    | 0.5 / 2.5 / 11.9    |
| `"--x\n{-`    | 1.1 / 12.5 / 190.0   | 0.6 / 2.7 / 13.8    |
| `do{-`        | 0.8 / 8.1 / 123.8    | 0.6 / 2.5 / 13.4    |
| `Foo.bar{-`   | 0.4 / 4.6 / 72.2     | 0.5 / 1.8 / 7.4     |
| U+2028 `{-`   | 3.0 / 35.0 / 568.2   | 0.8 / 2.5 / 12.6    |
| `"\`          | 6.4 / 83.1 / 1254.7  | 4.1 / 4.5 / 22.4    |
| `T'` (ours)   | 2.9 / 2.3 / 27.1     | 2.7 / 4.8 / 25.6    |
| `A'1'` (ours) | 0.6 / 2.5 / 6.6      | 1.3 / 5.1 / 15.7    |

The causes: an unclosed `{-` makes Prism's lazy `[\s\S]*?` scan to the end of the text at each
`{-` (ours looks `-}` up: `nextOccurrence`), and a qualified chain with no name after it makes
`hvariable` rescan the rest of the chain from every part (ours: a failed chain fails at every
later start in it but a lower-case letter after a `'`, so the search jumps to the chain's end;
the walk itself is memoized on the whole text, since `A'b.` cuts a fragment at every `b`). A
third cause, found in review: unclosed strings whose quotes are escaped (`"\` repeated, so every
string runs to the end of the text) make Prism's greedy string scan to the end from each `"`
(ours: `stringEnd` is memoized on the whole text). No
rematch cascade stays quadratic: `"--`, `--"`, `"{--`, `{-"--`, `` `a`" ``, `"\`a\`--x\n`,
`'"'"` and the like are linear in both.

Also linear in both, ours slower in absolute terms on inputs made only of tiny tokens (64k
characters, ours / Prism): `1.5e` 25.5 / 3.7 ms, `'\1` 28.6 / 4.4 ms, `---` 11.4 / 0.5 ms (every
position is a `--` whose lookbehind fails). Real files are within 1.5x.

## Speed

From `check-language` (21 corpus files, 172k characters), the final run: warm ours 11.7 ms,
Prism 7.9 ms (1.47x); cold ours 48.4 ms, Prism 25.6 ms. Earlier runs: warm 10.9 / 7.6 ms
(1.44x), 11.6 / 7.7 ms (1.51x).

## For a reviewer

- The corpus is small (21 files: every distinct `.hs`/`.lhs` file on this machine, mostly
  nixpkgs scripts, free-5.2's examples and editor test samples, plus hoogle's platform list).
  The random inputs carry most of the weight.
- `chainEnd`'s fragment mapping (a chain that runs past the fragment's end stops at the last part
  that starts in it) is only reached after 64 parts in one fragment; the long-chain pieces reach
  it, and the planted clipping bug is caught.
