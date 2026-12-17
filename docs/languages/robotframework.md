# Robot Framework

`src/languages/robotframework.ts`, from `prism-robotframework.js` as Obsidian loads it (alias
`robot`): no other component changes it, no hook, no other language inside it. The effective
grammar (`scripts/dump-grammar.ts robotframework 4`) is prismjs 1.30.0's file. Token types in
Obsidian's order: `settings`, `variables`, `test-cases`, `keywords`, `tasks` (each `alias:
section`, built by `createSection` with its own inner grammar), then `comment` (greedy,
lookbehind). Each section's inner grammar is `section-header`, the section's own types, `tag`,
`variable`, `comment` (greedy); `test-cases`, `keywords` and `tasks` add a name type
(`test-name`, `keyword-name`, `task-name`, alias `function`), `documentation` (the
`[Documentation]` setting) and `property`; `settings` adds its own `documentation` and
`property`. Only the comments are greedy. No shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- **Sections** (`^ ?\*{3}[ \t]*<name>[ \t]*\*{3}(?:.|[\r\n](?!\*{3}))*`, `i`, `m`): a header at
  a line start, after at most one space; the name is folded for ASCII only (`/i` without `u`:
  `*** Keywords ***` with the Kelvin sign and `SETTİNGS` are no headers). The body runs
  to a `\r` or `\n` followed by `***` (that break is left out) or to a U+2028/U+2029, which
  neither alternative takes: a U+2028 ends a section, and what follows is plain text or a
  top-level comment. Unknown tables (`*** Comments ***`, `*** Setting ***`) are no section, and
  their lines stay plain text. Not greedy, so a top-level comment before a header can't cut it.
- **`section-header`** (`^ ?\*{3}.+?\*{3}`, no `m`): only at the section's start; `.+?` needs at
  least one character, so `******` is no header and `*******` is one.
- **Names** (`test-name` and the others, settings' `property`: `([\r\n] ?)(?!…)(?:\S(?:[ \t]\S)*)+`):
  at most one space after the line break (` ?` giving it back leaves `\S` to match a space); a
  run of non-space characters with single blanks inside, so two spaces or a blank before another
  `\s` (U+00A0, `\v`) end it. Settings' `property` doesn't start at `...` or `#`; the names only
  not at `#`.
- **`property`** in tests (`([\r\n](?: {2}|\t)[ \t]*)(?!\[|\.{3}|#)…`): an indent of two spaces
  or a tab, all blanks taken (giving one back leaves a blank where `\S` must match), so a cell
  starting with `[`, `...` or `#` is none.
- **`documentation`**: settings' after a line break and at most one space, `Documentation`
  (case-sensitive), tests' after `[Documentation]` anywhere; then two spaces or a tab, all blanks,
  no `#`, and the rest of the line plus every continuation line (`\r\n`, `\r` or `\n`, blanks,
  `...`). `\r\n?` giving its `\n` back would leave `...` to match at the `\n`, so `\r\n` is one
  break; a U+2028 ends it.
- **`tag`** (`([\r\n](?: {2}|\t)[ \t]*)\[[-\w]+\]`): at a line's first cell only, after an
  indent of two spaces or a tab.
- **`variable`** (`((?:^|[^\\])(?:\\{2})*)[$@&%]\{(?:[^{}\r\n]|\{[^{}\r\n]*\})*\}`): the sigil
  after an even run of backslashes, which must start after a non-backslash or at the fragment's
  start (`^` without `m`); one level of nested braces, on one line (a `\r` or `\n` ends the
  outer braces and the nested ones alike; U+2028 and U+2029 are allowed inside both).
  Inside, `punctuation` is `^[$@&%]\{` and `\}$` of the token's text: after the first
  punctuation the rest is a new fragment, whose own end is checked (`${a}` gives `${`, `a`, `}`).
- **`comment`** (`(^[ \t]*| {2}|\t)#.*`, `m`, greedy): a `#` at a line's first non-blank, or
  after two spaces or a tab. The lookbehind has to start at `from` or later (a `^[ \t]*` start
  before `from` doesn't count, two spaces straddling it neither). A comment that starts in an
  earlier token (a property `a\t#b`, a documentation) is dropped by Prism's greedy rule, and one
  that starts in text and overlaps a variable swallows it (rematch).

## Planted bugs (recipe step 5)

Each planted alone from a saved copy (restored with `cp`):

| Bug                                                                | Caught by                                                          |
| ------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `section-header`'s lazy `.+?` allowed to be empty (backtracking)   | all five `section-header[0]`, random input (all four comparisons)  |
| comment's two-space lookbehind allowed to start one before `from`  | all six `comment[0]`                                               |
| an odd backslash run before a sigil accepted (escape rule)         | every `variable[0]`, random input, real files                      |
| section names folded with `toLowerCase` (Unicode, not ASCII-only)  | `settings[0]`, `keywords[0]`, `tasks[0]`, random input             |
| section body continuing past U+2028 (line terminator)              | all five sections, random input with other whitespace, long random |
| `\r\n` not one break in documentation continuations                | the four `documentation[0]`, random input, long random             |
| names after any number of spaces (` ?` as ` *`)                    | `property[0]` (settings) and the three name types, random input    |
| documentation allowed to start with `#` (lookahead)                | the four `documentation[0]`, random input                          |
| a one-space indent accepted for `(?: {2}\|\t)`                     | `tag[0]`, `property[0]`, `documentation[0]` of several sections, … |
| nested braces in a variable allowed to hold `\r` and `\n`          | the seven `variable[0]`, random input (all four comparisons)       |
| a variable's outer braces ending at U+2028 too                     | the seven `variable[0]`                                            |
| documentation continuing across U+2029 (only U+2028 ends it)       | the four `documentation[0]`                                        |
| comment's `^[ \t]*` walk going back past `from` (`a >= from` kept) | survives: equivalent                                               |

The nested-braces and U+2028 variable bugs and the U+2029 documentation bug survived a first
review (no piece had a line break or U+2028 inside braces, or `...` after a U+2029); pieces
`${a{b\nc}}`, `${{\r}}`, `${a{\r\n}}`, `${a\u2028b}`, `${a{\u2028}}` and documentation followed
by U+2028/U+2029 and `...` now catch them. The last two are caught at matcher level only, and
can't change tokens: variables and documentation run only inside a section, whose body ends at
U+2028/U+2029, or inside a name or property (`\S` runs). The comment walk is equivalent: the
two walks differ only when blanks run back past `from`; the planted walk then ends before `from`
and is rejected by `a >= from`, and the real one stops at `from` with a blank before it, so
`from` is no line start and it is rejected too (at `from = 0` both stop alike).

The case-folding bug needed pieces with the Kelvin sign and a dotted capital I
(`*** Keywords ***`, `*** SETTİNGS ***`); they were added before planting.

## Growth

`scripts/growth.ts` (through `check-language`): 0 of 545 inputs grow faster than 8x. Probed by
hand, at 4k, 16k and 64k characters against Prism, then 16k/64k/256k for ours: unclosed
variables (`${a `, `${a{`, `${`), backslash runs, comments overlapping variables (`  #${x}`,
`\n  #${x}`, `${a}  #`, `\n  a  #${x} ${y}`, `${  #}`), `[Documentation]` and `Documentation`
with and without continuations and comments, tags followed by comments, names, `a#`, `a #`, all
inside a test-cases, settings and variables section and at the top level, and sections cut by
U+2028 between top-level comments. All linear in both (for example `\n  a  #${x} ${y}` in a
test-cases section: ours 11.8 / 29.3 / 150.8 ms at 16k / 64k / 256k; Prism 10.2 / 41.5 ms at
16k / 64k). No growth test: nothing needed fixing. Every pattern but the comments is not greedy
(one search per fragment, no rematch), and the comment's rematches stay within its line.

A line of `*` outside any header (`***` repeated after `*** Test Cases ***\n`, one line) was
slow but linear: each section matcher tried every overlapping `***` (82 ms at 256k characters,
Prism 2 ms). A `***` that fails leaves no other candidate on its line (a candidate starts a line
or follows a line start's space), so the search now goes on from the next line: 0.2 / 0.7 /
4.1 ms at 16k / 64k / 256k (Prism 0.1 / 0.3 / 2.3 ms).

Matchers jump to their required characters with `nextOccurrence` (`#`, `{`, `[`, `***`,
`Documentation`, `[Documentation]`) and check lookbehinds backwards; the line-start patterns
try each `\r`/`\n` in the fragment. No scan needed memoizing.

## Speed

`check-language`: 142 files, 351,485 characters; warm ours 9.8 ms, Prism 6.7 ms (1.45x); cold
60 ms against 27.1 ms (a busy machine: both slower than before).

## Corpus

No Robot Framework files on this machine (searched `/nix/store`, `/usr/share` and `~` for
`*.robot` and `*.resource`; the `.resource` files there are Unity game assets), and RosettaCode
has no Robot Framework: the corpus is the 135 GitHub files in `test/corpus/github.json` and
Prism's 7 fixtures (142 files). `test/corpus/robotframework.txt` only records that.
