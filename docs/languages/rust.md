# Rust

`src/languages/rust.ts`: prism-rust.js as Obsidian loads it (no other component modifies it;
`dump-grammar.ts rust 3` gives the file's patterns unchanged). Names: `rust`. Closure
parameters are tokenized with Rust itself (`rest: rust` inside `closure-params`), as in Prism;
the parity suite stops at that `rest`. An attribute's inside is Rust's own `string` pattern
(the same pattern object in ours, as in Prism).

## Prism quirks reproduced

- **Block comments nest four levels deep** (the regex substitutes `<self>` twice and then
  `[^\s\S]`): a fifth-level `/*` fails the comment at that start altogether, and the match is
  then found at the next `/*` (`/*/*/*/*/* deep */*/*/*/*/` is a comment from the second opener).
  The alternatives take disjoint characters and each nested comment has one way to match, so the
  regex can't backtrack into a shorter match: a depth counter gives the same result. A backslash
  before `/*` stops a start (`(^|[^\\])`) but not a nested opener.
- **Line comments**: not after `\` or `:` (`http://x` has no comment; `:///` has one from the
  second `/`).
- **String prefixes have no `\b`**: `xr"q"` is `x` + `r"q"`; `rb"q"` is `r` + `b"q"`. A raw
  string closes at the first `"` followed by (at least) its number of `#` (`r#"a"##` leaves a
  `#`); an unclosed raw string falls back to a plain string from its quote. A `"` string's
  body takes any character after a backslash (line breaks included).
- **Chars are UTF-16 code units**: `'😀'` is no char (two code units); U+2028 is a char body,
  but not after a backslash (`.`). `\x` needs `[0-7]` then a hex digit (`'\x8f'` is not a
  char); an incomplete `\x`/`\u{…}` falls back to `.` (the `x`/`u` alone), which then needs the
  closing quote right after it. `\u{…}` takes one to six hex digits, each followed by any
  number of `_`; a seventh fails.
- **Attributes**: a string inside may hold brackets (`#[doc = "]"]`); a `[` outside a string, or
  a string that doesn't close, fails the attribute at that `#`.
- **Closure parameters**: both alternatives give the same token (the pipes and what is between
  them, line breaks included). The first needs one of `=(,:` or a `move` (with `\b` before it,
  any whitespace or none after it) right before the opening pipe, whitespace only between; the
  second a `{` or `->` after the closing pipe. The lookbehind (the opener, `move`) must start at
  `from` or later.
- **Numbers**: a `.` after a word character is a `\b`, so `.5` there is a number: tuple fields
  `t.0.1` gives the number `.0`, then `.` and `1` (the rest is a new fragment, and a `.` at
  its start has no `\b` before it). `1.` backs off to `1` (the fraction needs a digit).
  Hex digits include `f`, so `0x1f32` is all digits, not a suffix. Suffixes are tried in the
  regex's order, each followed by `\b` (`1i8x` is no number; `1u` is).
- **namespace** backs off a segment before a turbofish: `a::b::<T>` gives `a::` (the loop gives
  back its last segment, and a final segment followed by `\s*<` fails the lookahead).
- **module-declaration** (`self::a::b::`, `crate :: a`): the name after the first `::` must end at
  a `\b` (`self::a1B` fails); the optional rest takes what it can.

## Planted bugs (recipe step 5)

Each was planted alone, the suite run, the file restored from a copy:

| Bug                                                                             | Caught by                                                 |
| ------------------------------------------------------------------------------- | --------------------------------------------------------- |
| backtracking: namespace doesn't back off a segment before `::<`                 | `namespace[0]`                                            |
| backtracking: number doesn't back off from `1.` to `1` (`1.x`, `1..2`)          | `number[0]`, tokens on random input and the corpus        |
| lookbehind: closure-params opener allowed one character before `from`           | `closure-params[0]`                                       |
| lookbehind: line comment's lookbehind character allowed before `from`           | `comment[1]`, tokens on random input                      |
| lookbehind: `move` without its `\b`                                             | `closure-params[0]`, tokens on random input               |
| lookbehind: raw string's `b` allowed before `from`                              | `string[0]`, `attribute[0] > string[0]`                   |
| escape: `\` + U+2028 accepted in a char (only `\r`/`\n` refused)                | `char[0]`, tokens on random input                         |
| line terminator: U+2028 refused as a char body                                  | `char[0]`, tokens on random input                         |
| `\u{…}` with seven hex digits                                                   | `char[0]`, tokens on random input                         |
| `\s+` after `fn`/`struct`/`mod` as `\s*`                                        | `function-definition[0]` and two more, tokens, the corpus |
| one memo for string and attribute bodies (`"rust-str"` for both)                | long random input only                                    |
| number: only the longest run of digits tried before the suffix (no shorter run) | not caught: equivalent (below)                            |

The last one survives because it is equivalent: a shorter run of digits is followed by a digit
or `_` and a digit. No suffix starts there (`f32`/`f64` are hex digits themselves, so in a hex
run they extend the run to the same end, followed by the same character; `_`, `i`, `u` can't
follow a digit inside the run). Both versions find the same end. The matcher still tries the
shorter runs, as the regex does.

## Growth

`scripts/growth.ts rust 8 400`: 0 of 716 inputs grow faster than 8x. Hand probes (every pair and
many triples of openers: `"`, `'`, `r#"`, `/*`, `//`, `#[`, `|`, `= |`, `::`, `*/`, …, at 2k →
8k and 4k → 16k characters) found the cases below.

Prism is quadratic where ours is linear (cases in `test/parity/rust.test.ts`). 4k → 16k
characters, best of 3:

| Input repeated | ours         | Prism              |
| -------------- | ------------ | ------------------ |
| `r#""`         | 1.6 → 5.1 ms | 8.8 → 119 ms (14x) |
| `r"#`          | 0.5 → 2.0 ms | 0.3 → 4.6 ms (17x) |
| `r##"#"`       | 0.6 → 2.6 ms | 4.6 → 67 ms (15x)  |
| `"//`          | 1.4 → 2.4 ms | 1.5 → 19 ms (12x)  |
| `"]#[`         | 2.0 → 1.7 ms | 2.8 → 21 ms (7x)   |

Raw strings look up their closing `"#…#` (`nextOccurrence`); string and attribute bodies are
memoized (`rust-str`, `rust-attr`); comments look up `/*`, `//` and the line end. A block
comment's scan is not memoized (its result depends on the depth it starts at), but a failing
scan stops at the fourth unclosed opener after its own, so starts that scan to the end are at
most four: `/*/*/*/*a` repeated is linear (`/*` + balanced comments, never closed, too).

### Known quadratic inputs: Prism's rematch cascades

A greedy match swallows a token an earlier greedy pattern found (a char `'"'` swallows the start
of a string, a string swallows a block comment, closure parameters `|"= |` swallow a string), and
the rematch runs the earlier patterns over the rest, where they swallow the next token, and so on
to the end of the text, once per such match. The engine runs Prism's algorithm step for step, so
these stay quadratic (as in Python and SQL); the tokens differ after each cascade, so avoiding them
would need a single-pass first stage that reproduces the cascade's result. Measured (best of 3, a
busy machine; tokens identical, checked at 1, 2, 5 and 300 repeats in `rust.test.ts`):

| Input repeated | 4k chars: ours / Prism | 16k chars: ours / Prism |
| -------------- | ---------------------- | ----------------------- |
| `'"`           | 67 / 400 ms            | 1211 / 22048 ms         |
| `"'`           | 70 / 407 ms            | 1218 / 22535 ms         |
| `b'"'`         | 51 / 343 ms            | 872 / 17961 ms          |
| `'ab'"`        | 31 / 231 ms            | 542 / 11397 ms          |
| `"= \|`        | 17 / 125 ms            | 267 / 6285 ms           |
| `"::\|`        | 19 / 125 ms            | 312 / 6153 ms           |
| `= \|r#"`      | 11 / 209 ms            | 175 / 12030 ms          |
| `*/*/"`        | 7.6 / 8.5 ms           | 126 / 123 ms            |

Many variants behave alike (any unit with a `"` and a `'`, or a `"` and an opener of
closure parameters: `= |`, `::|`, `(|`, …). Prism grows 40–60x for 4x the text on most of them
(quadratic plus garbage collection); ours ~16x. `*/*/"` is the one where ours is no faster than
Prism (each string swallows the comment after it).

## Speed

`check-language.ts rust` (233 corpus files, 1.85M characters):

```
{"language":"rust","files":233,"chars":1852990,"coldMs":{"ours":191.9,"prism":131.1},"warmMs":{"ours":128.9,"prism":93.9},"warmRatio":1.37}
```

Within 2x of Prism warm; not profiled further.

## For a reviewer

- `number` is a small backtracking search written out (integer part, `.`, fraction, exponent,
  suffix, `\b`), each quantifier tried longest first; most of those choices can't change the
  result (see the surviving planted bug), but it is kept exact rather than relying on that.
- `char` and `lifetime-annotation` jump with plain `indexOf("'")`, not a lookup: a `'` that
  starts no char costs a constant, and `char` is greedy (one search per match).
- On a fresh worktree `check-language.ts` reports a typecheck failure before its build step
  (`scripts/*.ts` import `../dist/index.js`); it passes once `dist/` exists.
