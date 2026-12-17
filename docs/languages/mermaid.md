# mermaid

`src/languages/mermaid.ts`: prism-mermaid.js as Obsidian loads it. No component modifies it, it
has no hook, and it is built on no other language, so it reuses nothing and shares no grammar
objects. The effective grammar (`scripts/dump-grammar.ts mermaid 3`) is prismjs 1.30.0's file.
Prism knows it only as `mermaid`. No shared file changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (`%%.*`, greedy) and `string` (`"[^"\r\n]*"`, greedy): only CR and LF end a string,
  so a U+2028 inside one is fine (the same holds for every quoted part below: `label`, `text`,
  `inter-arrow-label`).
- `style` (`^([ \t]*(?:classDef|linkStyle|style)[ \t]+[\w$-]+[ \t]+)\w.*[^\s;]`, m): every
  quantifier before `.*` is followed by a character it can't take, so the only backtracking is
  `.*` giving back to the line's last character that is neither whitespace nor `;`. The token
  needs two characters after the indentation's name: `style a b` has none, `style a bc` gives
  `bc`, `style a x ;` gives `x`, and `style a x ` gives `x` (U+00A0 is `\s`). The word must
  be followed by a space or tab (`styleX a b c` is nothing). Inside, `property`
  (`\b\w[\w-]*(?=[ \t]*:)`) takes a whole `[\w-]` run or nothing: `a-b-c:d` is one property; a
  failed run fails for every start in it (`-x:1` gives `x`).
- `inter-arrow-label` (greedy): the label part `[^\s".=-](?:[^\r\n.=-]*[^\s.=-])?` runs to the
  first `[\r\n.=-]`, where the closing arrow has to start, and only `[ \t]` may lie between the
  label's last non-space and the arrow: `-- a -->` is no label (U+00A0 is `\s` but not
  `[ \t]`), `-- a b -->` is. A `"` is fine inside an unquoted label after its first
  character (`-- a"b -->`). The closing arrow `--+[->]` without a `>` needs three dashes: the
  run's last dash is the `[->]` (`-- a --` is nothing, `-- a ---` is a label), and after a `>`
  nothing can be given back (`-- a -->>` and `-- a --->-` fail: the lookahead sees `>` or `-`).
  The lookbehind is one required character (there is no `^`): a text starting with `-- a -->`
  has no label there.
  Inside, `arrow` (`…$`) is the last arrow; `label` (`^([\s\S]{2}[ \t]*)\S(?:[\s\S]*\S)?`) runs
  from after the opener to the fragment's last non-space; `arrow-head` (`^\S+`) is the opener.
- `arrow[1]` (flow chart): a run of `=` or `-` given back always leaves `=` or `-` next, which
  neither `[>ox]` nor the lookahead `(?![<>ox.=-])` accepts, so only whole runs count; the five
  alternatives are tried in order with the lookahead after each (`o--o` is `[<ox]…[>ox]?`,
  `-.-x` is `-\.*-` then `x`; `--->>` is nothing).
- `arrow[2]` (sequence): `-?` given back makes the head a `-`, so `-->>>` fails rather than
  falling back to `->>`. `<<---` fails (`(?!-)` after two dashes), and `<<-` is tried before `<-`.
- `arrow[3]` (class): the alternatives in order, each with its lookahead: `--|>` falls back to
  `--` only if the lookahead after `--|>` fails, which then also fails after `--` (it sees `|`).
- `label` (`(^|[^|<])\|(?:[^\r\n"|]|"[^"\r\n]*")+\|`, greedy; `^` without m is the text's start):
  the body is deterministic (a `"` can only start a string), so the match ends at the `|` where it
  stops, or there is none: `|"q|x"|` is one label, `|"|` none, `||` none (no body).
- `text` (`(?:[(\[{]+|\b>)(?:[^\r\n"()\[\]{}]|"[^"\r\n]*")+(?:[)\]}]+|>)`): the openers are
  taken whole. If the body doesn't stop at a closer, backtracking gives back pieces of the body
  until a `>` outside a string (not the body's first piece) closes it: `a>x>y` gives `>x>`,
  `[a>b` gives `[a>`. `\b>` needs a word character before the `>` (`x>(` no, `a>b>` yes).
- `annotation` and `keyword[1]` have `i` without `u`: only ASCII letters fold (`ſtate` and
  `<<ſervice>>` are nothing).
- `keyword` (greedy, m): `(?![\w$-])` makes a keyword the whole `[\w$-]` run at the line's
  start (`stateDiagram-v2`, not `stateDiagram` then `-v2`; `graph-x` nothing). `end(?:[ \t]+note)?`
  falls back to `end` when the note is no whole word (`end notes` gives `end`); `note` alone is
  no keyword, only `note over`, `note left of`, `note right of`.
- `entity` (`#[a-z0-9]+;`) is lower case only (`#AB;` is nothing).
- `operator`: `&` needs a word character before it (spaces and tabs between) and after it: the
  match starts at that word character, which decides leftmost against a `:` (`a & b :`).

## Planted bugs

Each bug was planted alone in a copy of `mermaid.ts`, the suite (`test/parity/mermaid.test.ts`)
run, and the file restored from the copy (`cp`):

| Bug                                                                                                        | Caught by                                                                 |
| ---------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------- |
| closing arrow `--+[->]` without `>`: two dashes accepted (the run's last dash is the `[->]`; backtracking) | `inter-arrow-label[0]`, random tokens (all three kinds), real files       |
| `label`: lookbehind character before `from` accepted (a greedy match's lookbehind must be in the fragment) | `label[0]`, random tokens (all three kinds), real files                   |
| quoted strings: CR doesn't end them (only LF)                                                              | `text[0]`, `string[0]`, random tokens (all three kinds)                   |
| case folding: Unicode (`toUpperCase().toLowerCase()`, so `ſ` folds to `s`)                                 | `annotation[0]`, random tokens (all three kinds), after adding `ſ` pieces |

The case-folding bug survived the first pieces (no `ſ` in them); the pieces now have `ſtate`,
`elſe`, `aſ`, `<<ſervice>>`, `<<abſtract>>`, `[[ſoin]]` and `<<Kind>>` with the Kelvin sign.

## Growth

Fixed (linear now; `growth("mermaid", …)` cases):

- `"\nstyle a bc"`: every line is a style, so the rest of the text stayed one fragment, and each
  search for the style words looked for `classDef` and `linkStyle` with `indexOf` to the end of
  it. Before: 205 ms at 64k (Prism 20 ms); after: 11 ms. The needles are looked up
  (`nextOccurrence`) now, also in the arrow, text and annotation searches.
- `"=="`, `"-"` (runs of arrow characters): every `=` and `-` was an inter-arrow-label
  candidate, each recorded in the memo below; only a run's first character can be one (the
  lookbehind excludes `[<>ox.=-]`), so the candidates skip the rest of the run now. Before: 47 ms
  at 256k for `==` (Prism 1.1 ms); after: 4 ms.
- `"<<choice>>"` and `"|a|]-- a --o"`: the memoized body scans recorded every character (a map
  entry each); a step is now a run of plain characters or one string.

`'-||-- a"b -->'`: each unit's inter-arrow label fails on the next unit's dash, and only the
last one matches. Every string (greedy) rematch searches `inter-arrow-label` from its fragment
to that last match, beyond the rematch's reach. Ours searched over the same failing candidates
each time (3.9 s at 64k; Prism 650 ms); the first accepted candidate from a position is memoized
now (`firstAccepted`, also for `label`, `string` and both keywords): 18 ms at 16k, 89 ms at 64k,
650 ms at 256k (Prism 35 ms at 16k, 650 ms at 64k). What is left is the engine walking its token
list to the far match on each search, as Prism does: superlinear in both, so it is with the
cascades below (tokens checked, no timing test).

Prism's own rematch cascades (quadratic in both; `CASCADES` in the test checks the tokens at 1,
2, 5 and 120 repetitions, no timing test). A `label` takes a string's quotes into its body (or a
string holds a `|`); the later `string` (greedy) overlaps it, and the rematch finds the next
label one unit on, to the end of the text, once per unit. Times for 4k and 16k characters:

| Unit                | Ours              | Prism             |
| ------------------- | ----------------- | ----------------- |
| `"x\|y"`            | 146 ms → 2,476 ms | 184 ms → 8,028 ms |
| `\|a"b\|c"\|`       | 73 ms → 1,261 ms  | 79 ms → 2,903 ms  |
| `-- "q\|x" ---`     | 45 ms → 724 ms    | 64 ms → 2,878 ms  |
| `"x\|y"->`          | 118 ms → 2,008 ms | 113 ms → 4,727 ms |
| `"\|` (2k → 8k)     | 80 ms → 1,323 ms  | 72 ms → 2,442 ms  |
| `\|"` (2k → 8k)     | 85 ms → 1,466 ms  | 116 ms → 2,449 ms |
| `-- "a\|` (2k → 8k) | 10 ms → 159 ms    | 13 ms → 670 ms    |

`{"|` is the same family, and so is every input the growth search of `check-language.ts`
reports (all with a `"` and a `|`, Prism 38x to 51x for 4x the text): `"x|y"`, `|a"b|c"|`,
`-- "q|x" ---`, `o==o"x|y"`, `=>||--o{-- "q|x" ---` (ours 2,905 ms, Prism 2,491 ms at 16k: the
one where ours was not faster in that run), `-.->"x|y"-- a"b -->` (485 ms, Prism 522 ms) and
`-- "quoted" -->-- "q|x" ---`. Fixing them needs a single-pass stage that reproduces the cascade's
result (as noted for SQL and JSON in AGENTS.md).

The growth search's other REVIEW lines are timer noise. The units without both a `"` and a `|`
change from run to run: at 4k to 16k characters a unit takes a few milliseconds, and at that size
garbage collection and the other jobs on this machine decide the ratio. Every one measured again
is linear. Best of three runs (best of five at 1M), ours and Prism, in ms:

| Unit                               | 16k / 64k / 256k  | Prism            | 64k / 256k / 1M     | Prism               |
| ---------------------------------- | ----------------- | ---------------- | ------------------- | ------------------- |
| `}o--o{`                           | 1.9 / 16.1 / 62.1 | 0.9 / 4.2 / 40.1 |                     |                     |
| `}\|..\|{`                         | 3.9 / 9.5 / 52.7  | 0.8 / 3.6 / 46.9 |                     |                     |
| `-x::`                             | 3.7 / 22.5 / 97.5 | 7.5 / 8.2 / 82.9 | 13.7 / 85.3 / 412.4 | 12.5 / 70.2 / 273.0 |
| `..>1`                             | 10.0 / 9.1 / 41.8 | 7.0 / 3.3 / 26.8 |                     |                     |
| `a>b--text-->`                     | 8.2 / 9.5 / 62.2  | 5.7 / 3.4 / 42.0 | 8.9 / 51.0 / 220.1  | 4.0 / 36.8 / 156.2  |
| `\|\|)`                            | 2.4 / 7.5 / 49.6  | 0.5 / 2.7 / 22.2 | 7.7 / 41.2 / 193.9  | 2.9 / 26.0 / 110.7  |
| `\nsequenceDiagram<-.-`            | 7.9 / 5.6 / 25.3  | 3.0 / 1.4 / 5.9  |                     |                     |
| `"a\rb"`                           | 3.1 / 12.1 / 49.0 | 0.6 / 2.8 / 22.8 |                     |                     |
| `"a\n`                             | 2.0 / 9.4 / 44.3  | 0.1 / 0.6 / 2.2  |                     |                     |
| `["q"]`                            | 3.9 / 4.7 / 24.1  | 0.4 / 1.5 / 8.6  |                     |                     |
| `\ngitGraph-- a \t-->`             | 3.9 / 5.4 / 41.2  | 0.7 / 3.1 / 26.8 | 6.0 / 40.0 / 175.0  | 4.9 / 26.5 / 110.4  |
| `\nC -->\|label\| D`               | 13.3 / 6.8 / 34.4 | 3.0 / 2.8 / 9.4  |                     |                     |
| `-->>`                             | 1.4 / 5.8 / 32.1  | 3.7 / 2.2 / 15.7 |                     |                     |
| `\nstyle a fill:#f9f,stroke:#333;` | 2.0 / 4.1 / 38.6  | 4.0 / 5.4 / 26.3 | 8.2 / 39.4 / 161.3  | 4.2 / 24.0 / 107.0  |
| `\nA[Start] --> B{Is it?}`         | 8.8 / 5.6 / 29.9  | 0.5 / 1.9 / 9.8  |                     |                     |
| `\nA & B --> C & D`                | 3.0 / 5.2 / 40.0  | 0.5 / 2.3 / 14.3 | 4.8 / 40.5 / 157.5  | 2.7 / 24.2 / 111.0  |
| `\nA ==>\|thick\| B`               | 3.0 / 6.1 / 34.6  | 0.5 / 1.8 / 9.8  |                     |                     |
| `\nstyle a x `                     | 2.1 / 3.8 / 22.7  | 0.4 / 1.4 / 5.8  |                     |                     |

From 256k to 1M, ours takes 3.9x to 4.8x the time for 4x the text, and Prism takes 3.9x to 4.6x.
Ours is slower than Prism on these units by a constant factor (the `"a\n` unit the most, at
20x Prism's few milliseconds), but not slower in how it grows.
Hand-probed mixes of the other openers (comments
with strings and labels, unclosed strings, brackets and texts, style lines with quotes or `|`,
inter-arrow labels with comments, labels or strings) are linear.

## Speed

From `scripts/check-language.ts mermaid`, on 223 corpus files (732k characters):
`{"coldMs":{"ours":59.6,"prism":26.3},"warmMs":{"ours":25.3,"prism":16.4},"warmRatio":1.55}`
(1.36 to 1.93 over the runs on this machine, which other jobs share).

## For a reviewer

- Real code: no RosettaCode for Mermaid. 150 GitHub files (`test/corpus/github.json`), Prism's 9
  fixtures, and `test/corpus/mermaid.txt`: the one `.mmd` file on this machine (snacks.nvim's test
  image) and 63 Markdown files with ` ```mermaid ` fences (obsidian-tasks' status diagrams and
  approval files, Quartz docs, mermaid's and other packages' READMEs, flutter's impeller docs).
  The Markdown files are tokenized whole as Mermaid, prose included: they test the fenced
  diagrams and a lot of non-Mermaid text, which still has to come out as Prism's.
- `firstAccepted` memoizes "the first candidate from here on that matches" for the greedy
  patterns; it is correct only because each candidate's test is independent of `from` (each
  candidate's lookbehind character is at `from` or later by construction). The `^` case of
  `label` (a `|` at the very start) is handled before it, as it depends on `from`.
- The cascades above make ours about 25% slower than a version without the memo on those inputs
  (the memo's bookkeeping), in exchange for the linear `-||-- a"b -->` family.
- `note (?:left|right)[ \t]+of` needs a blank before `of` (`t > r` in `keywordI`): the pieces
  `\nnote leftof A` and `\nnote rightof` catch a version without that check (both are plain text
  in Prism). The `q > e` check before `end`'s `note` has no such piece, because removing it changes
  nothing: `nameAt` takes the whole `[\w$-]` run, so `endnote` is a different name from `end`. When
  the name is `end`, the character after it is not a word character, so `note` cannot start there.
