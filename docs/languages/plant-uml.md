# plant-uml

`src/languages/plant-uml.ts`: prism-plant-uml.js as Obsidian loads it. No other component modifies
it, it is built on no other language, and it has no hook. The effective grammar
(`scripts/dump-grammar.ts plant-uml 3`) is prismjs 1.30.0's file. Prism knows it as `plant-uml`
and `plantuml` (the registry has both).

`arrow > expression` (the text in an arrow's `[…]`) tokenizes with PlantUML itself
(prism-plant-uml.js sets its `inside` to `Prism.languages['plant-uml']`); `plant-uml.ts` does the
same with its own grammar object.

## Line-start patterns

`comment`, `preprocessor`, `delimiter`, `keyword[0]` and `divider` are `^…` with the `m` flag and
greedy. Each is tried at every line start from `from` on (position 0 or after LF, CR, U+2028,
U+2029; between CR and LF too); its result there doesn't depend on `from`, so `byLine` memoizes
the first matching line start per line start (one memo per pattern). The lookbehind group
`(^[ \t]*)` takes only spaces and tabs (not U+00A0, `\v`): giving one back leaves a space or tab
where the pattern needs `'`, `/'`, `!`, `@` or a letter, so it is taken whole.

- `comment`: `'.*` to the line's end, or `/'` and the first `'/` after it (`/'/` is no comment:
  `'/` has to start after the `/'`). An unclosed `/'` is no comment, and the line's other
  alternative can't match either.
- `delimiter`: `@enduml` / `@startuml` and no word character after (`@startuml_` is none).
- `keyword[0]`: the alternatives in the regex's order, each with its own choices, the first one
  followed by `\s` or the text's end (`(?=\s|$)`, and `\s` already holds every line terminator):
  `end note` before `end`, `end notex ` falls back to `end`; `fork again` before `fork`,
  `fork againx` gives `fork`; `else` fails before `elseif`; `usecase/`. `abstract\s+class` and
  `end\s+…` cross line breaks (`\s+`).
- `divider` `^==.+==$`: `.+` runs to the line's end and gives back until `==` ends the line, which
  can only be the last two characters: at least five characters (`====` is none).

## arrow

```
(^|[^-.<>?|\\[\]ox]) PREFIX (?:BODY RIGHT | LEFT BODY RIGHT?) SUFFIX (?![-.<>?|\\\]ox])
PREFIX = [[?]?[ox]?                 SUFFIX = [ox]?[\]?]?
BODY   = -+D-+ | \.+D\.+ | -+(?:ATTR-*)? | ATTR-+ | \.+(?:ATTR\.*)? | ATTR\.+
D      = [drlu]|do|down|le|left|ri|right|up              ATTR = \[[^[\]]*\]
LEFT   = <{1,2}|\/{1,2}|\\{1,2}|<\||[#*^+}xo]     RIGHT = >{1,2}|\/{1,2}|\\{1,2}|\|>|[#*^+{xo]
```

`arrowAt` walks the regex's choices in its order (PREFIX's optional parts taken first, then not;
each BODY alternative's ends; `{1,2}` two then one; RIGHT before no RIGHT in the second form; the
SUFFIX parts taken, then not), and returns the first end where the lookahead holds. Runs of `-`
and `.` are taken whole: what can follow one (D, RIGHT, SUFFIX, the lookahead) never accepts a
`-` or `.`, so giving one back can't succeed. Where backtracking decides:

- `-//-`: RIGHT `//`, then the lookahead sees `-`; RIGHT gives back to `/`, and `/` is not in the
  lookahead's set: the arrow is `-/`. (`\\` gives back to no avail: `\` is in the set.)
- `<-[a` (an unclosed ATTR): `-+(?:ATTR-*)?` drops the ATTR, and `[` is not in the lookahead's
  set: `<-` (while `<-[a]x` is one arrow, RIGHT `x`). `[a]->`: PREFIX takes the `[`, nothing fits, and without it the BODY is
  `ATTR-+`.
- `<|--`: `<{1,2}` first (BODY fails at `|`), then `<\|`.
- `a -l-x` is an arrow (`-l-` and RIGHT `x`); `a -l-` is none (the first form needs a RIGHT, the
  second a LEFT).
- `^` has no `m`: only the text's start (the lookbehind character is optional there only). The
  lookbehind character can't be `o`, `x`, `?`, `[` or `]`, which PREFIX takes instead: `bo->`
  is `o->` after `b`.

The search: every BODY starts with `-`, `.` or `[` at most four characters after the arrow's start
(PREFIX and LEFT take at most two each), so starts are tried in order in the windows before those
characters (`nextOccurrence`), each once. ATTR's `]` and the next `[` are found by lookup; long
runs of `-` and `.` are memoized.

Inside: `expression` `(\[)[^[\]]+(?=\])` (one or more, then `]`), `punctuation`
`\[(?=$|\])|^\]` (no `m`: `$` and `^` are the arrow's text's ends: the `[` of an unclosed ATTR at
the end, and a `]` at the start of what the expression leaves).

## Other Prism quirks reproduced

- `text` `(\[[ \t]*[\r\n]+(?![\r\n]))[^\]]*(?=\])`: the runs are taken whole (the lookahead after
  `[\r\n]+` forbids giving one back); only CR and LF count (U+2028 is no line break here); the
  content runs to the first `]` (it may hold `[` and line breaks) and may be empty (`[\n]`). With
  no `]` after the line break, no later `[` can have one either.
- `keyword[1]` `\b(?:elseif|equals|not|while)(?=\s*\()`: no `\b` after the word (`not(` but not
  `notx(`), `\s*` across line breaks.
- `time` (i flag, ASCII-only folding): `@1:2:3` and `@2000/12/31` need exactly two more parts and
  a boundary; `@1:2x` falls back to `@1` (`[+-]?\d+\b`), `@12a` is none. `@:name` takes `[+-]\d+`
  only when a boundary follows (`@:x+6a` is `@:x`); `@:Start` matches (`[a-z]` with `i`).
- `color` (no `i`): `[a-z_]+` then `\b`, else `[a-fA-F0-9]+` then `\b`: `#abc` the first, `#ABC`
  the second, `#abcG` and `#gold1` none (no boundary after either run).
- `variable`: `$` and word characters, or `%` lower-case letters `%` (`%Page%` is none).
- `punctuation`: one of `:,;()[]{}`, or `...`.

## Planted bugs

Each bug was planted alone in a copy of `plant-uml.ts`, the suite run, and the file restored from
the copy (`cp`):

| Bug                                                                        | Caught by                                                   |
| -------------------------------------------------------------------------- | ----------------------------------------------------------- |
| RIGHT `/{1,2}` doesn't give back (`-//-` → `-/`; backtracking)             | `arrow[0]`, random tokens (all kinds), alias                |
| arrow: the lookbehind character may lie at `from` itself (lookbehind edge) | `arrow[0]`, random tokens (all kinds), alias                |
| `[ \t]*` also takes `\v` and U+00A0 (whitespace rule)                      | `preprocessor`, `delimiter`, `text`, `keyword[0]`, other ws |
| `time`: `[a-z]` without the `i` flag's folding (`@:Start`; case folding)   | `time[0]`, random tokens (all kinds), alias                 |
| `text`: U+2028 counts as a line break in `[\r\n]+` (line terminator)       | `text[0]`, random with other whitespace, long random        |
| arrow: with an ATTR found, BODY doesn't fall back to the bare run (`<-[a`) | `arrow[0]`, random tokens (all kinds), alias                |
| block comment: `'/` searched from right after `/` (`/'/` an empty comment) | `comment[0]`, random tokens (all kinds), alias              |
| the start window before a BODY character is 3 wide, not 4 (`[x<<-`)        | `arrow[0]`, random tokens, long random                      |
| line memos: `preprocessor` shares `comment`'s memo name                    | long random input (both long-input tests)                   |
| run memos: dots share the dashes' memo name                                | not caught: equivalent (below)                              |

A review planted four more, each removing one `keyword[0]` alternative (`merge` and `title` from
`end\s+(…)`, the plain keywords `robust` and `nwdiag`), and all four survived: neither the pieces
nor the corpus had those words at a line start (36 of the 93 plain keywords and 6 of the 8 `end`
forms were missing). Two things catch them now: pieces with those words at line starts, and the
test "every keyword[0] alternative, against Prism", which reads the alternatives from Prism's
own regex (so a missing or misspelt word shows up as well) and tries each, its `\s+` as a space,
a line break and a space-tab-space run, at a line start, after indentation and mid-line, followed
by the end, spaces, line terminators, U+00A0, `\v`, a word character, `-`, `/` and `(`. All four
re-planted bugs fail it (and the random-input tests), as do removing `hexagon` or misspelling
`storage`, which no piece has.

The equivalent one: a memo maps a position to the end of the run that contains it, and the only
key outside a run is the run's end (a different character). A run of the other character never
starts there and looks up only positions 65 and more into itself, all of its own character, so
the two runs' keys never meet.

## Growth

`check-language.ts`' growth search (650 inputs) flags nothing on a quiet machine. On a loaded one
(the last run) it flagged three, all linear when re-timed at 4k, 16k, 64k and 256k characters:

| Unit repeated                        | Ours (4k, 16k, 64k, 256k) | Prism (4k, 16k, 64k, 256k) |
| ------------------------------------ | ------------------------- | -------------------------- |
| `-down->[o->`                        | 6.8, 9.9, 22.9, 118 ms    | 2.1, 1.6, 12.5, 66 ms      |
| LF `notes ` LF `==a==`               | 4.5, 7.9, 19.3, 74 ms     | 0.7, 0.7, 2.9, 11 ms       |
| LF `@startuml` LF `"a bwhile` LF `(` | 1.6, 3.3, 16.1, 69 ms     | 2.5, 19.8, 330, 10,969 ms  |

The last is quadratic in Prism (each string swallows the next delimiter and the rematch searches
to the end) and is a growth test. A later run (load average 37) flagged nine more, again all linear when
re-timed (4x to 6x per step up to 256k):

| Unit repeated           | Ours (4k, 16k, 64k, 256k) | Prism (4k, 16k, 64k, 256k) |
| ----------------------- | ------------------------- | -------------------------- |
| `<-[` LF `skinparam `   | 6.5, 6.3, 18.5, 105 ms    | 5.8, 32.7, 476, 10,177 ms  |
| `->o]` LF `if `         | 2.8, 8.0, 37.0, 139 ms    | 0.7, 3.4, 22.9, 80 ms      |
| `..>@:1` LF `=====` LF  | 1.9, 7.0, 25.9, 129 ms    | 0.4, 1.0, 10.5, 70 ms      |
| LF `start` LF           | 1.3, 7.0, 32.9, 130 ms    | 0.3, 1.1, 4.2, 18 ms       |
| `..`                    | 2.2, 6.5, 20.2, 99 ms     | 0.1, 0.8, 3.6, 26 ms       |
| `)-->`                  | 1.9, 4.6, 25.5, 139 ms    | 0.9, 2.8, 26.3, 124 ms     |
| `-[#red]>`              | 3.1, 6.4, 10.6, 66 ms     | 0.9, 1.1, 4.3, 42 ms       |
| `%%<\|..`               | 2.5, 6.6, 25.7, 88 ms     | 0.6, 2.8, 20.2, 83 ms      |
| `equals(` LF `=====` LF | 1.0, 2.7, 16.5, 75 ms     | 0.3, 0.6, 5.3, 34 ms       |

The final run (load average 27) flagged `-/!` (9.9x) and LF `!include x` LF LF
`repeat while (more?) is (yes)` LF (16.3x); re-timed: 10.4, 8.8, 43.6, 197 ms (Prism 4.8, 4.7,
25.8, 195 ms) and 5.7, 9.3, 20.1, 70 ms (Prism 1.0, 1.0, 6.2, 31 ms), linear. Each run on this
machine flags a different handful near the 8x line; none has held up when re-timed.

The run after the review (load average 15) flagged `/-/` (8.4x); re-timed: 20.5, 12.5, 76.0,
351 ms (Prism 13.8, 9.0, 56.7, 396 ms), linear in both.

A review re-timed two more flags of the growth search, `a<--` (8.6x) and `(x->` (8.1x), on the
built package: linear in both.

| Unit repeated | Ours (4k, 16k, 64k, 256k) | Prism (4k, 16k, 64k) |
| ------------- | ------------------------- | -------------------- |
| `a<--`        | 1.4, 5.4, 16.1, 75.6 ms   | 0.4, 1.7, 18.6 ms    |
| `(x->`        | 1.0, 4.5, 21.0, 74.0 ms   | 0.4, 1.7, 20.1 ms    |

`<-[` LF `skinparam ` is quadratic in Prism (`text`'s scan to the end from each `[`) and is a
growth test too. The second is linear but about 7 times slower than Prism: one
divider per two lines leaves a fragment per line, and each of the patterns that aren't greedy
pays a fixed cost per fragment (lookups through `located`) where Prism's regexes run natively.
The corpus speed below is within 2x.

The first run flagged
`"\n  !define $v %page% x"` at 9.9x and 5 ms; re-timed at 4k, 16k and 64k characters it was
2.0, 2.7 and 5.3 ms (Prism 0.6, 0.7, 2.3 ms): timer noise.

Probing by hand (units repeated to 4k and 16k characters, best of three, ours from the built
package, then Prism):

Prism is quadratic and ours linear; these are `growth("plant-uml", …)` cases:

| Unit repeated       | Ours (4k → 16k) | Prism (4k → 16k) | Why Prism is quadratic                                    |
| ------------------- | --------------- | ---------------- | --------------------------------------------------------- |
| `[` LF              | 2.4 → 8.3 ms    | 12.7 → 219 ms    | `text`'s `[^\]]*` scans to the end from every `[`         |
| `[` LF `a`          | 1.8 → 6.3 ms    | 8.0 → 130 ms     | the same                                                  |
| `[` LF `"`          | 4.1 → 6.5 ms    | 11.1 → 192 ms    | the same                                                  |
| `"[` LF             | 1.5 → 6.4 ms    | 9.0 → 126 ms     | the same                                                  |
| `[` LF `'`          | 1.8 → 8.5 ms    | 8.1 → 131 ms     | the same                                                  |
| LF `/'`             | 1.2 → 5.0 ms    | 2.7 → 39.5 ms    | the block comment's `[\s\S]*?'\/` from every line start   |
| LF `/'"`            | 0.9 → 3.9 ms    | 1.8 → 21.5 ms    | the same                                                  |
| `"` LF `@enduml` LF | 2.0 → 4.2 ms    | 5.4 → 41.4 ms    | each string swallows a delimiter; the rematch searches on |

In ours `text` stops at the first `[` without a `]` after it, `'/` is found by lookup, and the
line-start patterns are memoized per line start. At 16k, 64k and 256k characters ours stays
linear on all of them (for example `[` LF: 17, 49, 303 ms; LF `/'`: 5, 22, 122 ms; the larger
steps include garbage collection).

The review found more rematch cascades, quadratic or worse in Prism and linear in ours (re-timed
on the built package, best of three; Prism not run past 16k on the first, which takes 5 minutes
at 64k). A string swallows the line-start tokens between its quotes (a preprocessor line, a line
comment, a text block's opener, a delimiter); the rematch runs the earlier patterns again to the
end of the text, where the block comment's `[\s\S]*?'\/` and `text`'s `[^\]]*` scan to the end
from every unclosed opener, and those matches swallow tokens in turn:

| Unit repeated          | Ours (4k, 16k, 64k, 256k) | Prism (4k, 16k, 64k)     |
| ---------------------- | ------------------------- | ------------------------ |
| `"` LF `!` LF `/'`     | 3.4, 6.5, 28.2, 136 ms    | 74.5, 4,893, ~308,000 ms |
| `"` LF `'x"`           | 2.2, 4.6, 15.2, 83 ms     | 6.6, 86.4, 1,499 ms      |
| `"` LF `[` LF          | 2.0, 6.0, 28.4, 136 ms    | 5.7, 74.3, 1,217 ms      |
| `[` LF `"` LF `/'`     | 2.5, 6.6, 29.6, 136 ms    | 3.8, 83.5, 1,161 ms      |
| LF `'-[` LF            | 2.0, 9.0, 36.1, 135 ms    | 3.9, 67.8, 1,037 ms      |
| `"` LF `/'` LF `!`     | 1.0, 4.9, 25.1, 146 ms    | 4.5, 23.3, 349 ms        |
| `"` LF `/'x'/`         | 1.0, 2.5, 13.8, 59 ms     | 2.8, 38.3, 557 ms        |
| `-["]->"`              | 3.7, 4.5, 20.8, 93 ms     | 4.4, 24.5, 324 ms        |
| `"-[a]->"`             | 0.7, 3.1, 13.8, 63 ms     | 1.8, 19.3, 266 ms        |
| LF `@startuml"` LF `'` | 1.4, 2.3, 15.5, 60 ms     | 1.6, 15.7, 228 ms        |

(Prism's 64k time for the first is the review's.) The first three rows and LF `'-[` LF are
`growth("plant-uml", …)` cases. Some linear inputs are several times slower in ours than in
Prism, for example `"` LF `-[`: 1.1, 4.4, 21.5, 92 ms against 0.3, 0.6, 2.6 ms (each string ends
at the next line's `"` and leaves fragments that the patterns that aren't greedy each pay a fixed
cost on); the speed gate measures the corpus only, where ours is within 2x.

Other probes that stayed linear in both, or in ours where Prism is faster but linear: strings
mixed with every greedy opener before them (`"->`, `"` LF `'x` without a closing quote, `"` LF `!a`, `"` LF `class `,
`"` LF `==a==` LF, `"@1`, `"]`, `"/'`, `-"`, `-"-`, `"-"->`, `<-"`, `-[a]->"`), unclosed
attributes and runs (`-[`, `-[a`, `--[`, `-[` LF `]-`, `-`, `.`, `<-`, `-l`, `-l-`, `.l.`,
`[a]-`, `-[]-`, `-[a-[b]->]`), comments with quotes (LF `'"`, LF `'/"`, `[` LF `'`), keywords at
line starts (LF `end `, LF `fork `, LF `abstract`), times, colors and variables. No rematch
cascade where both are quadratic was found.

## Speed

From `scripts/check-language.ts plant-uml`, on 111 corpus files (867 k characters):
`{"coldMs":{"ours":131,"prism":53.8},"warmMs":{"ours":48.4,"prism":30.4},"warmRatio":1.59}`.

## For a reviewer

- The corpus is thin on local files: RosettaCode has no PlantUML, and this machine has one
  PlantUML file (sdbus-c++'s class diagram in `/nix/store`). The 111 files are 99 from GitHub
  (`test/corpus/github.json`: C4-PlantUML and its copies, themes galleries, course diagrams),
  Prism's 11 fixtures and that one file. Many of the GitHub files are C4-PlantUML macros (mostly
  preprocessor lines), so sequence, activity and timing diagrams are less covered by real code
  than by the pieces.
- `arrowAt` is the part to read: it relies on "runs are taken whole" (argued above) and enumerates
  every other choice. The matcher test compares it with the regex on 10,000+ random inputs that
  have every LEFT, RIGHT, D, ATTR, PREFIX and SUFFIX form and the lookahead's characters after
  them.
- No shared file changed apart from `registry.ts` (generated).
