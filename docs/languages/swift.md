# swift

`src/languages/swift.ts`: prism-swift.js as Obsidian loads it. No other component modifies it,
it requires no other language, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts swift 3`) is prismjs 1.30.0's file. Prism knows it only as `swift`.
Both string patterns have an `interpolation` whose `inside` is Swift itself (set after the
grammar exists, as prism-swift.js does). No shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- `comment` (greedy, lookbehind `(^|[^\\:])`): a `//` or `/*` after a `\` or `:` is no comment
  (`http://x`, `\/* */`). Block comments nest two levels only: inside a nested `/*` the first
  `*/` closes it, and the outer comment then needs its own `*/` (`/* /* x */` is no comment from
  the first `/*`; the search moves on and finds `/* x */`). Every position has at most one unit
  (`/` not before `*`, `*` not before `/`, a nested comment, anything else), so the scan is a
  single pass, memoized (`swift-block-comment`); a nested `/*` finds its close by lookup.
- `string-literal[0]` (greedy, lookbehind `(^|[^"#])`, lookahead `(?!["#])`):
  - The single-line form is tried first at every `"`: `"""a"""` is the multi-line form only
    because the single-line one (`""`) is followed by a `"`. A string followed by `"` or `#`
    fails as a whole (`"a"#` is no string; nothing is given back: no unit starts with a `"`,
    so the loop can only end where it stopped). `""""` closes nothing: a multi-line string
    whose closing `"""` is followed by a fourth quote fails (`"(?!"")` refuses the quote that
    would make the close shorter).
  - Single-line: a line break (CR or LF only; U+2028 is fine) ends it as a failure, except after
    a backslash (`\` and `\r\n` as one unit, or any other character but `(`). `\(` needs its `)`
    with at most two levels of parentheses inside (`[^()]` takes quotes and line breaks, so an
    interpolation can span lines and hold strings); a `\(` without it ends the string as a
    failure.
  - Both loops are single passes, memoized per form (`swift-string-line`,
    `swift-string-block`); the parenthesis scan is its own memo (`swift-round`, on the text a
    fragment is part of, via `located`), used by strings, interpolations and `#if`.
- `string-literal[1]` (raw strings, greedy): the `#` run is taken whole (a shorter run has a `#`
  after it where a `"` is needed), after a character that isn't `"` (a `#` can't be before the
  whole run). The body is lazy: the first `"` plus as many `#`s as opened it closes it, with no
  lookahead after (`#"a"##` is `#"a"#` and a `#`). `\` before `#` has to open an interpolation
  (`\#(…)`, any number of `#`s) or the string fails; `\(` is plain text. The single-line form is
  tried first, so `#"""a"""#` is single-line (the third `"` closes it). Memoized per form and
  per `#` count (`swift-raw-line-<n>`, `swift-raw-block-<n>`).
- Inside strings: `interpolation` is everything between `\(` (or `\#…#(`) and its `)`,
  tokenized as Swift (empty for `\()`); `interpolation-punctuation` `^\)|\\\($` is a `)` that
  starts a fragment or a `\(` that ends one (no `m`); `punctuation` is a backslash before CR or
  LF (single-line form only). A `\\(` inside a string is an interpolation too (the inner
  pattern doesn't know the backslash is escaped).
- `directive`: `#if`/`#elseif` and conditions repeated as long as one follows (words, `(…)` with
  two levels, `!`, trailing `&&`/`||`, separated by spaces and tabs only, but a `(…)` may span
  lines): `#if a b c` is one directive. `#elseif` without a condition is nothing (`else\b`
  fails before `if`), as is `#if` alone (other-directive then takes it).
- `literal`: the word after `#` has to be one of the list, whole (`#fileX` is an
  other-directive).
- `label` (lookbehind): the first alternative's group is `break`/`continue`, so its token is the
  spaces and the word after it (`break outer` gives ` outer`, space included). The second (no
  group) is a word that doesn't start with a digit before `\s*:\s*(for|repeat|while)\b`.
- `function-definition`: `func`, one or more `\s` (JavaScript's, U+00A0 and line breaks
  included), and the whole word after.
- `number` (`i`, ASCII folding): `[\d_]+` comes first, so `_` runs are numbers (`__`, `_1`; a
  lone `_` is `omit` first). A fraction followed by a word character is given back (`1.5x` is
  `1`, `0x1.g` is `0x1`); `0X`, `E`, `P`, `0B`, `0O` fold.
- `class-name`: a capital, then either nothing more in the word or a lower-case letter
  somewhere in it (`AB` is no class name; `constant` takes it).
- `operator`: `.` alone is punctuation; `.` followed by an operator character or `.` starts an
  operator (`..<`, `.+`).

## Planted bugs

Each bug was planted alone in a copy of `swift.ts`, the suite (`test/parity/swift.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                             | Caught by                               |
| --------------------------------------------------------------- | --------------------------------------- |
| number: no fallback to `1` when the fraction ends inside a word | `number[0]`, random tokens (all kinds)  |
| comment: lookbehind character allowed before `from`             | `comment[0]`, random tokens (all kinds) |
| string: `\` then CR LF as two characters (escape rule)          | `string-literal[0]`, random tokens      |
| string: U+2028 ends a single-line string (line terminators)     | `string-literal[0]`, random tokens      |
| number: `0X` not folded (case folding)                          | `number[0]`, random tokens              |
| number: `E` not folded in the fraction                          | `number[0]`, random tokens              |
| raw string: `\#` without `(` taken as an escape                 | `string-literal[1]`, random tokens      |
| label: only a space (not any `\s`) after `break`                | `label[0]`, random tokens               |
| comment: a nested `/*` taken as two plain characters            | `comment[0]`, random tokens             |
| raw string: one memo for every `#` count                        | long random input (LONG_PIECES)         |
| one memo for both string forms                                  | long random input (both)                |
| parenthesis scan: an end past the fragment counts               | random tokens (all kinds)               |
| raw string: close refused when another `#` follows              | `string-literal[1]`, random tokens      |
| string: lookahead refuses `"` only, not `#`                     | `string-literal[0]`, random tokens      |
| directive: no blanks allowed between a word and its `(…)`       | not caught: equivalent (see below)      |

The raw-string memo bug survived at first: memoized scans only start on texts of 256 characters
and record after 64 steps, and no piece had a raw string that long. `test/parity/swift.test.ts`
now runs long random input of long comment, string, raw string and interpolation bodies
(`LONG_PIECES`, like Kotlin's), which catches it.

The directive bug is equivalent: a `(…)` after blanks that the word's optional part doesn't
take is taken by the next condition (`[ \t]*` then `(…)`), with the same `&&`/`||` after it, so
the directive ends at the same place either way.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) found nothing on the first run or the final one (0
of 749 on the final run) and one input on an earlier run, `"\(f(x))"` at 8.1x for 7 ms; re-timed at 4k / 16k /
64k / 256k / 1M characters it is linear (5.4 / 9.6 / 17.9 / 82.0 / 334.5 ms; Prism 2.2 / 8.9 /
22.4 ms up to 64k): timer resolution and warm-up at a few milliseconds.

Probed by hand (units mixing comment, string, raw string, interpolation and directive openers,
closed and unclosed: `"`, `"""`, `#"`, `##"`, `#"""`, `"\(`, `"\((`, `"a\` + LF, `#if (`,
`#if ((`, `#if a (`, `#if (a"x"`, `"\("`, `"\(")"`, `"a"#`, `#"\#(`, `"""\("""`, `//"` + LF,
`":/*`, `\/*`, `break "`, `#"""""#`, `"\("\("` and others, about 75 in all): all linear for us,
at 4k / 16k / 64k, several also at 256k and 1M. Where Prism is quadratic and ours linear, the
unit is in `test/parity/swift.test.ts` (`growth`):

| Unit       | Prism 4k / 16k / 64k (ms) | Ours 4k / 16k / 64k (ms) |
| ---------- | ------------------------- | ------------------------ |
| `/* a `    | 7.9 / 110.3 / 1739.2      | 2.2 / 2.5 / 6.0          |
| `/*/*"`    | 8.5 / 119.2 / 1779.4      | 3.7 / 13.1 / 51.8        |
| `"/*`      | 9.8 / 101.4 / 1632.7      | 1.0 / 3.4 / 13.8         |
| `/*"`      | 6.7 / 99.3 / 1581.0       | 0.7 / 3.0 / 12.8         |
| `"/*"`     | 5.4 / 75.8 / 1210.2       | 1.1 / 3.8 / 17.0         |
| `"//`      | 3.0 / 12.8 / 124.4        | 3.0 / 7.5 / 18.4         |
| `"""/*`    | 4.0 / 62.4 / 963.9        | 0.6 / 2.6 / 10.8         |
| `/*"""`    | 4.7 / 77.2 / 1859.3       | 0.6 / 2.2 / 10.0         |
| `#"//`     | 2.4 / 41.7 / 655.5        | 1.2 / 4.6 / 18.7         |
| `#"/*"#`   | 7.1 / 103.8 / 1561.1      | 0.7 / 3.0 / 12.9         |
| `"\(/*`    | 5.0 / 61.3 / 1117.0       | 0.9 / 2.3 / 7.7          |
| `"\(/*")"` | 3.1 / 55.2 / 876.2        | 0.7 / 2.7 / 15.5         |
| `"\(#"`    | 2.9 / 42.3 / 677.6        | 1.2 / 4.3 / 19.3         |
| `"\(#"""`  | 3.7 / 56.1 / 905.9        | 2.2 / 6.3 / 25.1         |

The causes: an unclosed block comment makes Prism's search for `*/` run to the end at every
`/*` (ours: single-pass scan, memoized, nested closes by lookup), and a string that swallows a
comment (or the reverse) makes Prism rematch the other greedy pattern over the rest; an unclosed
`\(` makes the string pattern's parenthesis loop run to the end at every `"` (ours: the
parenthesis scan is memoized). No input was found where Prism's own rematch cascade stays
quadratic for us.

Long runs of characters that start nothing are slower than Prism in absolute terms though
linear: `"` repeated is 7.0 ms at 64k against Prism's 0.5 ms (each `"` is looked up and its
lookbehind refused; Prism's regex rejects the whole text in one native pass), and similar for
`"""`, `#"`, `##"` (6–10 ms at 64k against Prism's 0.5–1 ms). At 1M characters, `"` repeated
takes 119 ms.

## Speed

From `check-language` (126 corpus files, 159k characters), the final run: warm ours 9.9 ms,
Prism 7.0 ms (1.41x); cold ours 40.5 ms, Prism 32.1 ms. An earlier run: warm 11.1 / 7.8 ms
(1.42x), cold 40.2 / 30.2 ms.

## For a reviewer

- The corpus is small files (126 files, 160k characters, mostly Flutter's iOS/macOS sources and
  test samples of editor plugins found in `/nix/store`); there were no larger Swift sources on
  this machine. Raw strings, `#if` conditions with parentheses and multi-line strings are rare
  in it: the random-input suites carry those.
- The raw-string memo is per `#` count: many distinct counts, each unclosed, would cost one scan
  per count (as for Lua's levels before its closer table); Prism scans to the end at each
  opener there anyway.
