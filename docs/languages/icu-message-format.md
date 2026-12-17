# ICU MessageFormat

`src/languages/icu-message-format.ts`, from `prism-icu-message-format.js` (no other component
changes it, no hook). Token types in Obsidian's order: `argument` (greedy), `escape` (greedy,
alias `operator`), `string` (greedy, `escape` inside). An argument's `content` has
`argument-name`, `choice-style`, `plural-style`, `select-style`, `keyword`, `arg-type` (alias
`keyword`), `arg-skeleton`, `arg-style`, `arg-style-text` (alias `string`) and `punctuation`.
The plural and select styles' `nested-message` (one pattern object, shared as in Prism) holds a
`message` whose inside is the language itself; `choice-style` has the language as its `rest`
(after `punctuation` and `range`). Every inside grammar is the language's own: none is shared
with another language.

## Prism quirks reproduced

- **The argument regex** is `\{(?:[^{}']|'(?![{},'])|''|STRING|SELF)*\}` with `SELF` nested 8
  levels deep (the 8th is `[]`, which never matches): a `{` inside 7 nested arguments fails the
  whole start. Its only choices are a quote before `:` or `=` (taken alone first, then as a
  string) and those of nested arguments; after a nested `}` the enclosing loop goes on, so what is
  left to match depends only on (position, level). `argumentEnd` runs the regex's backtracking
  over those states, most recent choice first, so the end is the regex's own choice (a quote
  before `:` that opens a string only when the shorter reading fails, a string that swallows a
  `}` and closes the argument further on). States that failed are remembered per text and end (a
  bit per level), which makes it linear where V8 backtracks exponentially (see Growth).
- **Strings** `'[{}:=,](?:[^']|'')*'(?!')`: the loop pairs a run of quotes from its start, so
  the first run of odd length closes the string on its last quote (`'{''}'` is one string,
  `'{''` none). Without an odd run after one start there is none after a later start either, so
  the first `'` + opener decides the greedy search. A quote before `{`, `}` or `,` inside an
  argument must start such a string or the start fails; before anything else (the end too) it
  is a lone quote.
- **`content` / `message`** `^(\{)[\s\S]+(?=\}$)`: needs 3 characters (`{}` has no content: both
  braces are delimiters). The delimiters are `.`, but only ever see `{` and `}` in tokens.
- **Styles** `^(\s*,\s*NAME\s*,\s*)\S(?:[\s\S]*\S)?`: anchored at the fragment's start (after
  `argument-name` took its token), from the first character that isn't a space to the last one
  (U+00A0, U+2028 and other `\s` count as spaces). `plural|selectordinal` for plural-style,
  `select` alone for select-style (`selectordinal ,` is not select). Case-sensitive.
- **`range`** `^(\s*)[+-]?(?:\d+(?:\.\d*)?|∞)\s*[<#≤]`: only at a choice fragment's
  start (so only the first case of each `|`-separated fragment, which `punctuation` cuts first).
  `1.<` and `∞≤` are ranges; nothing backtracks.
- **Selectors**: `=\d+` before `[^{}:=,\s]+` (`=` without digits is no selector); `keyword`
  inside is `^(?:few|many|one|other|two|zero)$` (plural) or `^other$` (select): the whole
  selector, case-sensitive (`One`, `others` are none).
- **`arg-style`**: `(,\s*)WORD(?=\s*$)`, with no `\b`: the word must be followed only by spaces
  to the fragment's end (`, shortx` is none). **`arg-skeleton`** `(,\s*)::[^{}:=,\s]+` needs one
  character after `::`.
- **`arg-style-text`**: after `^\s*,\s*` the rest of the fragment must be text, quoted `'…'`
  (anything but a quote inside) and braces nested at most 8 deep where the 8th must be empty
  (`{{{{{{{{}}}}}}}}` is, `{{{{{{{{x}}}}}}}}` isn't); nothing in it has a choice, so it is one
  pass.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                    | Caught by                                                                  |
| ---------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| `'` before `:`/`=` tried as a string first (backtracking order)        | `argument[0]`, both `nested-message[0]`, random input (all kinds)          |
| `arg-skeleton`'s `,` (lookbehind) may sit one before `from`            | `arg-skeleton[0]`                                                          |
| `'` before `,` read as a lone quote (escape rule of `'(?![{},'])`)     | `argument[0]`, `nested-message[0]`, random input (all kinds), real files   |
| `range`'s `\s*` skips ASCII spaces only (U+00A0, U+2028, … not)        | `range[0]`, random input with other whitespace, long random input          |
| `.` (delimiters) accepts U+2028/U+2029 (line terminators)              | `argument-delimiter[0]`, `message-delimiter[0]` (tokens can't show it)     |
| selector keywords folded to lower case (`One`)                         | both `keyword[0]` of selectors, random input (after adding `One`, `Other`) |
| `arg-style-text` allows 9 levels of braces (nesting depth)             | `arg-style-text[0]`, random input (all kinds)                              |
| a run of 4 quotes closes a string (odd-run rule)                       | random input (all kinds)                                                   |
| failed argument states not remembered                                  | the growth cases (exponential: the run never finished, killed at 900 s)    |
| argument searched to the end of the whole text, not the fragment's end | survives: equivalent (see below)                                           |

The last one is equivalent: `nested-message` is the only argument pattern that isn't greedy, and
its fragments always end where the style's text ends (`offset` before it is anchored at the
start, `selector` comes after it), so the fragment's end and the text's end are the same.

## Growth

`check-language`'s growth search: 0 of 558 inputs grow faster than 8x for 4x the text. A first
run (before the speed work below) flagged 12 inputs at a few milliseconds with ratios of 8x to
10x; measured again at 16k / 64k / 256k they were linear (for example
`{}{a, b, c, d}selectordinal` 3.4 / 10.4 / 47.5 ms, `'}'}` 2.0 / 13.3 / 86.7 ms; the 256k step
is dominated by the garbage collector on token-heavy texts).

Prism is superlinear on inputs where an argument's regex backtracks from every `{`; ours is
linear on all of them (failed states are remembered), and `test/parity/icu-message-format.test.ts`
has a `growth` case for each:

| Repeated unit                            | Prism 4k -> 16k                                                | Ours 16k / 64k / 256k |
| ---------------------------------------- | -------------------------------------------------------------- | --------------------- |
| `{a'=':':'`                              | exponential: 120 chars 1.1 s, 160 chars 101 s, 500 chars 153 s | 30 / 77 / 242 ms      |
| `{a':'}`                                 | 8.9 -> 128.9 ms (14.5x)                                        | 5.4 / 30.2 / 131.6 ms |
| `'{''{`                                  | 38.6 -> 645 ms (16.7x)                                         | 8.0 / 27.6 / 110.3 ms |
| `{'''{`                                  | 134.8 -> 1444 ms (10.7x)                                       | 4.6 / 22.1 / 92.8 ms  |
| `{'', plural, `                          | 3.1 -> 45.6 ms (14.8x)                                         | 2.6 / 9.7 / 46.0 ms   |
| `, a {b} c{n, select, other {x}{a'='b'}` | 5.5 -> 74.0 ms (13.5x)                                         | 22.3 / 25.3 / 67.9 ms |

(The machine was loaded during these runs: absolute times vary by 2x between runs; the ratios
are what matters.) Tokens were checked identical to Prism's on `{a'=':':'` repeated up to 160
characters (Prism needs 100 s there).

Two more growth cases guard our own structure: `{` repeated (each `{` tries the regex's 8
levels; linear in Prism too, but ours was 60 ns per state before the work lists stopped setting
`Array.length`, now about 15 ns) and keywords looked up by `nextOccurrence` (`words` in this
module): `{n, date numbers selected choicex date}`, where words that only start like a keyword
must not be scanned again from each fragment.

No rematch cascade was found: the hand probes mixing openers (`'{{`, `{'{`, `'{''{`, `':{`,
`'}{'`, `}{'=`, `{':`, `'''{'`, `{x, select, a {'{`, `{x, plural, =1 {{`,
`{x, choice, 1#{'{|`) are all linear for us.

## Speed

`check-language` (101 files, 989,349 characters): warm 10.5 ms against Prism's 7.8 ms (1.34x),
cold 41 ms against 18.5 ms:
`{"language":"icu-message-format","files":101,"chars":989349,"coldMs":{"ours":41,"prism":18.5},"warmMs":{"ours":10.5,"prism":7.8},"warmRatio":1.34}`.

Arguments that span whole JSON-like files (the corpus's `.arb` and l10n files are each one big
argument) put the content patterns over the whole file; `keyword` and `arg-type` find their
words by lookup instead of a character loop, and `punctuation` uses `indexOf`, which brought the
corpus from about 2x Prism's time to the figure above.

## For a reviewer

- The corpus is thin in real ICU MessageFormat: no RosettaCode language, no GitHub files in
  `test/corpus/github.json`, Prism's 5 fixtures, and local files that are mostly catalogs with
  simple `{name}` / `{0}` arguments (VS Code l10n bundles, game locale JSON, Flutter `.arb`
  files; the gallery's `intl_en.arb`, 137 KB, has the plurals and selects).
- `argumentEnd` and the per-text tables (`Tables`, kept in a `WeakMap` by the text index's memo
  map, so they live as long as the index does) are the parts to read closely.
