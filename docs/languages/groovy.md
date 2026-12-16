# groovy

`src/languages/groovy.ts` is prism-groovy.js as Obsidian loads it. It extends clike, replaces
`string`, `keyword`, `number`, `operator` and `punctuation`, inserts `shebang` and
`interpolation-string` (before `string`), `spock-block` (before `punctuation`) and `annotation`
(before `function`). No other component modifies it (prism-sas.js only embeds it), and in
prismjs 1.30.0 it has no hook (older versions had an after-tokenize hook for the
`interpolation-string`; 1.30.0 has an `inside` grammar instead). The effective grammar
(`scripts/dump-grammar.ts groovy 3`) is the same as prismjs 1.30.0's file. Prism knows it only as
`groovy`.

## Reused from clike

`comment[0]`, `comment[1]`, `class-name[0]` (and its inner `punctuation`), `boolean[0]` and
`function[0]` are clike's patterns (`extend` copies them, the regexes are the same), so
`groovy.ts` uses `clikeMatchers` for them. The `class-name` inside grammar is Groovy's own object
(as in Kotlin), so the suite tests its punctuation here. Apart from `registry.ts` (generated),
one engine file changed: `core/tokenize.ts` (see "Memory in the cascades" under Growth).

## Prism quirks reproduced

- **`interpolation-string`** (greedy) has three alternatives: `"""…"""` (lazy: the first `"""`
  the units reach; a backslash takes any character, line breaks included), then `"…"` or `/…/`
  with one body (`(["/])(?:\\.|(?!\1)[^\\\r\n])*\1`), then dollar-slashy `$/…/$`. At a `"`, an
  unclosed `"""` falls back to the `""` it starts with. In the one-line body a backslash takes any
  character but a line terminator, so a backslash before U+2028 fails the string, while a bare
  U+2028 is fine; a CR or LF fails it.
- **Slashy strings match any `/…/` on one line**, so `a / b / c` has the string `/ b /` (Prism's
  own TODO in the component). `//` and `/*` are comments first, but where a comment's lookbehind
  fails (`://`, `\//`) the `//` is an empty slashy string.
- **Dollar-slashy** `$/…/$`: inside, a `$` takes the `/` or `$` after it (`$/`, `$$` are
  escapes), a `/` is one unless a `$` follows. The units have no choices, so the first `/$` that
  starts a unit closes it: `$/$/$` is not closed by its middle (`$/` is one unit), `$//$` is.
  Line breaks are allowed.
- **`interpolation`** (`((?:^|[^\\$])(?:\\{2})*)\$(?:\w+|\{[^{}]*\})`, not greedy, inside the
  string token): an even run of backslashes before the `$`, and the character before the run is
  neither a backslash nor a `$`, so `"$$a"` has no interpolation, and `"$\\$a"` none either.
  `\w+` takes digits (`"$1"` interpolates). `${…}` has to close at the next brace. Slashy and
  dollar-slashy strings interpolate too.
- `interpolation-punctuation` is `^\$\{?|\}$` (no `m`): `${$a}` gives three punctuation tokens
  (as in Kotlin). The `expression` is Groovy again.
- **`string`** (`'''…'''`, then `'…'`) comes after `interpolation-string`, which is where most of
  the cascades below start: a `'…'` string that overlaps a `"…"` or `/…/` token swallows it.
- `shebang` (`#!.+`, greedy, alias `comment`) matches anywhere, not only at the start: `a #!b`.
  `#!` at the end of a line is none.
- **`number`** (`i` flag, ASCII folding only): `\b` at the start and at the end. `_` alone, and
  any word that starts with `_` followed by digits, is a number (`_`, `_1`; `_a` is not). The
  suffix `[glidf]` (`1g`, `1D`). A hex fraction `[\da-f_p\-]+` may end with `-`, and the regex
  gives fraction characters back until a `\b` holds: `0x1.-g` is a number (suffix `g` after the
  `-`), `0x1.-dx` is `0x1.-` (the `\b` between `-` and `d`). Without a hex fraction, giving back
  leaves the `.`: `1.5x` is `1`. `1e5x` and `0b12` give nothing.
- **`operator`** has the lookbehind `(^|[^.])`: no operator right after a `.` (`a.=`), and the
  lookbehind character must lie at `from` or later. `...` is no operator (`..` before a `.` fails,
  and the later starts have a `.` before them): it is punctuation (`\.+`). `..<`, `.@`, `.&`,
  `?.`, `?:`, `*.`, `**=`, `==~`, `=~`, `<=>`, `>>>=`.
- `annotation` (`(^|[^.])@\w+`, alias `punctuation`): `@1` is one; `a.@b` is not (a `.` before
  the `@`), and there `.@` is an operator instead (its lookbehind character is the `a`).
- `spock-block` (`\b(?:and|…|where):`): the word right before the `:`, starting at a word start.
  `when :` is none.
- `punctuation` includes `$` (a `$` outside strings).

## Planted bugs

Each bug was planted alone in a copy of `groovy.ts`, then the suite (`test/parity/groovy.test.ts`)
was run and the file restored from the copy (`cp`):

| Bug                                                                              | Caught by                                                         |
| -------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| number: hex fraction tried at its longest only, no giving back (backtracking)    | `number[0]`, random tokens (short, long, other whitespace)        |
| operator: the lookbehind character may be at `from - 1` (lookbehind edge)        | `operator[0]`                                                     |
| one-line strings: a backslash before U+2028 escapes it (escape, line terminator) | `interpolation-string[0]`, `string[0]`, random tokens (all kinds) |
| number: suffix `[glidf]` without `i` folding (case folding)                      | `number[0]`, random tokens (all kinds)                            |
| shebang: U+2028 after `#!` taken as a character (line terminator)                | `shebang[0]`, random tokens (long, other whitespace)              |
| interpolation: a `$` before the backslash run accepted (`[^\\$]`)                | `interpolation[0]`, random tokens (all kinds)                     |

All were caught on the first run, so no pieces had to be added. The lookbehind-edge bug is caught
only by the matcher test: the engine's non-greedy patterns always start at 0 in their fragment.
An independent review planted eight more, all caught: `$$` no longer an escape in the
dollar-slashy body; `${…}` closing at the next `}` with a `{` before it; an empty decimal
fraction (`1.x` as `1.`); `"""`/`'''` closing at the last quote of a run; the `'…'` body sharing
the `"…"` memo, and the `'''` body the `"""` one (long texts only); `cleanup` dropped from the
spock-block words; `**=` lexed as `**`. Its fuzzing (about 92,000 token comparisons with its own
atoms, padded edge cases and repeated pairs and triples) found no token difference.

With the dollar-slashy scan not memoized, the four `growth()` cases fail (15x to 17.6x for 4x the
text).

## Growth

`check-language.ts`'s growth search flagged 6 of 812 inputs. A search by hand over pairs of 19
atoms (comment openers and closers, every quote kind, `$/`, `/$`, `\`, `${`, `}`, …) and triples
ending in a string opener (3,249 units, ours only, 4k to 16k characters) flagged 491. For each of
them the number of matcher calls (ours) and of regex `exec` calls (Prism, after its greedy
patterns got their global copies) were counted at 1k and 4k characters: every one grows the same
in both (14x–16x; ours never makes more calls than Prism), so all are Prism's own rematch
cascades. The ones with linear call counts (`*/"/*`, `/(/`, `$''`, `**=.@a"$_x1"`, …) were timing
noise at a few milliseconds: from 16k to 256k characters they grow 10x to 29x for 16x the text.

Times from 4k to 16k characters, ours then Prism, with tokens equal at 1, 2, 7 and 300
repetitions (`CASCADES` in the test checks a representative of each at 1, 2, 5 and 300):

| Family                                                                | Unit repeated | Ours          | Prism          |
| --------------------------------------------------------------------- | ------------- | ------------- | -------------- |
| `'…'` swallows a `"…"` / `/…/` / `$/…/$` token reaching into the next | `'"'`         | 22.9x, 5.5 s  | 45.5x, 47.0 s  |
|                                                                       | `*/'\`        | 17.4x, 567 ms | 50.4x, 6.6 s   |
|                                                                       | `('/*'/=`     | 15.8x, 683 ms | 49.3x, 9.1 s   |
|                                                                       | `$'"`         | 17x, 2.3 s    | (2.37 M execs) |
| block comment / line comment (clike's family)                         | `/*/`         | 17.6x, 864 ms | 17.1x, 594 ms  |
|                                                                       | `/* c */`     | 11.1x, 233 ms | 16.1x, 172 ms  |

In the first family the greedy `string` (after `interpolation-string`) swallows a double-quoted
or slashy string that ends inside the next unit; the rematch runs `interpolation-string` over the
rest, which finds a new token reaching into the unit after, and so on: Prism makes about n²/4
`exec` calls for n units (7.1 M at 16k for `'"'`, ours 7.1 M matcher calls), and each of Prism's
is O(n) too, which makes it cubic. Ours are O(1) (memoized bodies, occurrence lookups), so ours
is quadratic and 4x–16x faster than Prism. In the comment family the call counts are the same
(4.7 M at 16k for `/*/`), and ours is 1.0x–1.5x Prism's time. A fix would need a single-pass stage
that reproduces the cascades' result (as for SQL and JSON in AGENTS.md). No timing tests.

### Memory in the cascades

The first family's swallowed tokens are `interpolation-string` tokens, which have an `inside`
grammar. The engine queues every such token in a map (`pending` in `core/tokenize.ts`) and
tokenizes the insides of the ones still in the stream at the end. Before this branch a swallowed
token stayed in that map, so memory grew with the square of the text: `'"'` repeated took 2.7 GB
at 20k characters and threw `RangeError: Map maximum size exceeded` at 26k (2^24 entries), and
the rehype plugin then left the block as plain text, while Prism returns 8,667 tokens there (in
180 s, 193 MB). `removeRange` now drops a swallowed token from the map. Measured (maximum RSS of
the process): 132 MB at 4k, 134 MB at 8k, 198 MB at 16k, 197 MB at 26k (9.7 s, 8,667 tokens).
The test "memory stays linear in a rematch cascade" counts the most tokens the map holds at once
for `'"'` repeated 1,000 times: 250,000 without the fix (n²/4), under 5,000 with it. No language
before Groovy had a greedy pattern with an inside grammar inside one of Prism's cascades, but the
fix is in the engine and applies to all.

Prism is quadratic and ours is linear for these (4k to 16k characters, ours then Prism). They are
`growth("groovy", …)` cases:

- `$/`: 1.9x / 16.1x (Prism 87 ms at 16k, ours 5.6 ms)
- `$/a`: 1.2x / 14.0x (54 ms)
- `$/$/`: 4.7x / 15.4x (91 ms)
- `$/` LF: 3.4x / 14.5x (41 ms)

An unclosed dollar-slashy string scans to the end of the text from each `$/`; the scan is
memoized (`groovy-dollar-slashy`). The other bodies are memoized per quote kind as well
(`groovy-triple-dq`, `groovy-triple-sq`, `groovy-dq`, `groovy-sq`, `groovy-slash`), and the
greedy matchers find `"`, `/`, `$/`, `'` and `#!` with `nextOccurrence`. Every greedy pattern
searches the whole text, so the memos live on it (no fragment memo issue). Unclosed `"`, `'`,
`/`, `"""`, `'''` repeated are linear in both.

### check-language's REVIEW

The final run's growth gate (all Prism's cascades above, so REVIEW, not FAIL):

```
"'\"'"                                   ours  23.0x  3927 ms   Prism  45.4x 44610 ms
"/*/"                                    ours  18.2x   848 ms   Prism  17.2x   515 ms
"*/'\\"                                  ours  16.4x   551 ms   Prism  53.7x 10468 ms
"('/*'/="                                ours  17.2x   520 ms   Prism  52.8x  9046 ms
"/* c */"                                ours  16.7x   221 ms   Prism  16.9x   145 ms
```

`/*/` is the slowest relative to Prism (1.5x to 1.75x at 16k between runs): every rematch call
of clike's `blockComment` searches `/` with `indexOf` (clike's matcher, not changed here).

A later run (after the memory fix) also flagged `'\        ''` LF `'`, `\/* c */{` and
`"""\$x"""a.@` at 5 to 6 ms (8.5x to 10.6x): timing noise on a busy machine. Ours, 64k → 256k →
1M characters: 6.6 → 28.1 → 127.5 ms, 6.1 → 47.5 → 236.7 ms and 5.0 → 36.3 → 174.5 ms (4.3x to
5.0x from 256k to 1M).

## Speed

From `scripts/check-language.ts groovy`, on 74 corpus files (101 k characters):
`{"coldMs":{"ours":22.3,"prism":9.9},"warmMs":{"ours":4.9,"prism":2.7},"warmRatio":1.78}`
(earlier runs, before the memory fix: warm 4.1 against 2.6 ms, 1.55; 3.9 against 2.6 ms, 1.51;
the machine was busier in this one).

## For a reviewer

- The corpus is small and Gradle-heavy: 74 distinct files under 60 KB were all this machine has
  (`.groovy`, `.gradle`, `Jenkinsfile`): Flutter 3.44.4's Android build scripts and Gradle
  plugin sources, nixpkgs' Gradle init scripts and tests, imgui and sentry Gradle files,
  nvim-treesitter-context and rainbow-delimiters Groovy samples, and an asn1 `Jenkinsfile`.
  Duplicates by content were removed.
- The interpolation's `expression` is Groovy itself (`expression.inside = groovy`, set after the
  grammar exists). The suite stops at it, as at any language.
- `number` tries the regex's give-backs with loops (hex digits, fraction, exponent digits) even
  where they can't succeed; each word start is tried once, so it stays linear.
