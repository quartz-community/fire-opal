# velocity

`src/languages/velocity.ts`: prism-velocity.js as Obsidian loads it. No other component changes
it; the effective grammar (`scripts/dump-grammar.ts velocity 3`) is prismjs 1.30.0's file on top
of markup as Obsidian has it. No hooks.

## The grammar

`Prism.languages.extend('markup', {})` (a deep copy of markup, `style` and `script` included),
then `insertBefore('velocity', 'comment', …)`: `unparsed`, `velocity-comment` (two patterns,
alias `comment`), `directive`, `variable`, then markup's `comment`, `prolog`, `doctype`, `style`,
`script`, `cdata`, `tag`, `entity`.

- Markup's patterns are reused (`markup.comment`, `markup.style`, …) where Prism's copy is the
  same. Two differ, and are velocity's own objects (markup.ts is untouched):
  - `doctype`: the copy's `internal-subset` is inside velocity (the clone refers to the clone),
    built with markup's `doctypeInside(velocity)`, as markdown and JSX do.
  - `tag`: prism-velocity.js sets `tag.inside['attr-value'].inside.rest = velocity`, so
    attribute values hold directives, references and comments. A copy of markup's `tag` whose
    `attr-value` has `rest: velocity`; everything else in it is markup's.
- The inner grammar (`velocity` in prism-velocity.js): `variable`, `string` (greedy), `number`,
  `boolean`, `operator`, `punctuation`, without the `i` flag. It is `directive`'s `rest` (after
  `keyword`); `variable`'s inside has `string`, `function`, `number`, `boolean`, `punctuation`.
  The top-level `variable` and the one in `directive`'s rest are one object.

## Prism quirks reproduced

- **Escapes** (`directive`, `variable`: `(^|[^\\](?:\\\\)*)` before `#` / `$`): the greedy pairs
  of backslashes either reach the `#` (an even run) or leave a backslash where it should be (an
  odd run; giving pairs back leaves one too). So `\#if` and `\\\#if` are text, `\\#if` is a
  directive, and the token starts at the `#` (the backslashes are in the lookbehind). The
  character before the run has to be at `from` or later: in a fragment that starts with `\\#if`
  there is none, so no directive (only at 0 with no backslashes does `^` stand in).
- **`unparsed` and `velocity-comment`** have `(^|[^\\])` only (one backslash, no pairs): `\\#*`
  is no comment, unlike `\\#if`. Lazy bodies end at the first `]]#` / `*#` after the opener
  (`#*#` is not a comment: the close can't overlap the opener). Without a close after the first
  opener there is none after a later one: the matcher stops. `##` runs to a line terminator
  (U+2028 and U+2029 too: `.`).
- **`directive`** (`i` flag): `#`, an optional `@`, then a name or `{name}`; `#@` with no name
  after it fails (giving the `@` back leaves `@` where the name should be). Arguments
  `\s*\((?:[^()]|\([^()]*\))*\)` are taken only when they close; units have one way to match, so
  the body from a position is one path (one level of nesting: `#a((b))` takes the arguments,
  `#a(((b)))` doesn't and stays `#a`). `#{1}` and `#-` are no directives.
- **`keyword`** (no `i` flag): `^#@?(?:[a-z][\w-]*|\{[a-z][\w-]*\})` matches only lower-case
  names, so `#Foreach(…)` is a directive (`i`) whose name is no keyword. `^` is the fragment's
  start: after `in` in `#if(in#b)` the fragment `#b)` starts with a keyword again. `\bin\b` in
  any directive.
- **`variable`** (`i` flag): `$`, optional `!`, then a name followed by any number of `.name`,
  `(…)` (up to the first `)`, anything in between, line breaks too) and `[…]` (at least one
  character: `$a[]` stops at `$a`), or `{…}` (non-empty). Nothing follows the pattern, so each
  optional part is kept as soon as it matches.
- **`function`** (inside `variable`, no `i`): a lower-case name after a character that is neither
  `\w` nor `-`, before `(`: `$a.Foo(1)` has none, `$a.f-x(` does.
- **`operator`**: `[=!<>]=?` first, `..` before `punctuation`'s `.`, and the word operators with
  `\b` on both sides (`ne` tried before `not`; `nex`, `net` are none).
- Markup inside: `<a href="$link">` gives `attr-value` with `=`, the quotes and a `variable`
  inside; tag names can't hold `$` (markup's `[^\s>\/=$<%]+`), so `<$a>` is text and a variable.

## Planted bugs (recipe step 5)

Each was planted alone (the file copied before and restored from the copy) and caught by the
suite:

| Planted bug                                                                         | Caught by                                    |
| ----------------------------------------------------------------------------------- | -------------------------------------------- |
| backtracking: directive arguments required once a `(` follows (no fallback to name) | `directive[0]`, random input, real files     |
| lookbehind edge: `unparsed` / `#*` lookbehind character allowed before `from`       | `unparsed[0]`, `velocity-comment[0]`, random |
| escape rule: odd backslash runs before `#` / `$` accepted                           | `directive[0]`, `variable[0]`, random        |
| case folding: `keyword` names with `i` (upper case accepted)                        | `directive > keyword[0]`, real files         |
| line terminators: `##` ending only at `\n` (not `\r`, U+2028)                       | `velocity-comment[1]`, real files            |
| `$a[]` accepted (`[^\]]+` as `*`)                                                   | `variable[0]`, random input                  |
| nested arguments: a second `(` inside `(…)` continuing the scan                     | `directive[0]`, real files                   |

## Growth

`scripts/growth.ts velocity`: 0 of 624 inputs grow faster than 8x. Rematch cascades and
unclosed openers probed by hand (4k → 16k characters, best of three, ms):

| Unit             | Ours             | Prism               |
| ---------------- | ---------------- | ------------------- |
| `$a(`            | 2.1 → 2.8 (1.3x) | 3.9 → 49.1 (12.6x)  |
| `$a[`            | 1.0 → 2.7 (2.9x) | 3.5 → 47.1 (13.3x)  |
| `${`             | 0.2 → 0.5 (2.8x) | 5.0 → 77.7 (15.4x)  |
| `$a.b(`          | 0.7 → 1.9 (2.7x) | 1.9 → 23.0 (12.4x)  |
| `<a #*`          | 1.8 → 6.9 (3.8x) | 8.4 → 136.0 (16.2x) |
| `<a b="$c(`      | 1.6 → 6.0 (3.8x) | 3.7 → 56.1 (15.2x)  |
| `<!DOCTYPE x[#*` | 1.3 → 4.7 (3.7x) | 4.3 → 67.9 (15.9x)  |
| `"#*`            | 0.1 → 0.3 (3.9x) | 1.1 → 17.0 (15.1x)  |
| `#* #[[`         | 0.1 → 0.2 (3.6x) | 0.6 → 8.9 (15.0x)   |
| `#a(`            | 1.5 → 4.3 (2.9x) | 3.3 → 5.5 (1.7x)    |
| `#a((`           | 0.7 → 4.0 (5.6x) | 0.9 → 4.6 (5.3x)    |
| `#*##`           | 0.3 → 1.9 (6.6x) | 0.7 → 5.4 (7.8x)    |

The last two are noise at these sizes: at 16k / 64k / 256k / 1M characters `#a((` takes 3.5 /
18.5 / 83.8 / 370 ms and `#*##` 2.6 / 2.7 / 13.1 / 64 ms (linear). Every unit probed is linear
for us up to 1M characters; none needed recording as quadratic. What keeps them linear:

- `(`, `)`, `]`, `}`, quotes and the openers `#[[`, `#*`, `##`, `#`, `$` are found with
  `nextOccurrence` (the text index, also for fragments: an unclosed `$a(` doesn't scan to the end
  each time, and greedy patterns searched again after every match don't either).
- Directive arguments (`argumentsEnd`) are a scan from paren to paren whose end doesn't depend on
  where it started: memoized (`velocity-arguments`) on the text the fragment is part of
  (`located`), since `directive` isn't greedy and leaves a new fragment after each match.

A second `check-language` run, with the machine's load average at 39, flagged (REVIEW) twelve
units at 8x to 13.5x, each about 10 ms at 16k, Prism alike (e.g. `#else` ours 10.6x, Prism
13.3x; `#{end}` 10.8x, Prism 9.4x): units of one or two directives or references, a token per
few characters. Measured again at 16k / 64k / 256k / 1M characters they are linear (`#else`
3.7 / 26.6 / 140 / 616 ms, `#{end}` 29.6 / 52.9 / 287 / 1026 ms, `#if(not $a)` 47 / 68 / 262 /
976 ms, `$a.b.c$a-b` 8.8 / 23.1 / 152 / 494 ms: about 4x per 4x from 256k on). The first run, on
a quieter machine, reported none of the 624 inputs. Load, not growth.

The growth cases in `test/parity/velocity.test.ts` are the inputs above where Prism is
quadratic, plus `#a(` and `#a( (x` (the memoized argument scan).

## Speed

`check-language`: 154 files, 323k characters: warm ours 13.8 ms, Prism 12.4 ms (1.12x); cold
55 ms vs 36 ms. Under heavy load (load average 39) a later run gave warm 36.4 vs 22.8 ms (1.59x).

## Corpus

No Velocity templates on this machine (`.vtl`, `.vm` under `/nix/store`, `/usr/share`, `~`), and
RosettaCode has no Velocity: the real files are the 150 GitHub files in `test/corpus/github.json`
(fetched centrally; many are Cisco DNA Center templates, so mostly `#set`/`#if`/`#foreach` over
network configuration text, with little HTML) and Prism's 4 fixtures.

## For a reviewer

- `tag` and `doctype` are velocity's own copies of markup's patterns (same matchers, different
  `inside`); the suite compares them with Prism's copies, not as shared grammars.
- The `escapedFree` check counts the backslash run backwards only down to `from`: a run that
  reaches below `from` can't have its lookbehind character at `from` or later anyway.
