# TAP

`src/languages/tap.ts`, from `prism-tap.js` as Obsidian loads it. No other component changes it
and it has no hook. The effective grammar (`scripts/dump-grammar.ts tap 3`) is prismjs 1.30.0's
file. Token types in Obsidian's order: `fail`, `pass`, `pragma`, `bailout` (`i`), `version`
(`i`), `plan`, `subtest` (greedy), `punctuation`, `directive`, `yamlish` (`m`, lookbehind, alias
`language-yaml`, inside: YAML). Obsidian loads `yaml` before `tap`, so `yamlish` has YAML inside
it: our `yaml` grammar object (`src/languages/yaml.ts`), tested in YAML's own suite. The only
shared file that changed is `registry.ts`, which is generated.

## Prism quirks reproduced

- **`fail` / `pass`** (`not ok[^#{\n\r]*`, `ok[^#{\n\r]*`): anywhere, not only at a line's
  start (`book` has a `pass` `ok`). The body stops at `#`, `{`, `\n` and `\r` only, so it runs
  across U+2028 and U+2029 and takes `}`. Both run before `directive`, so an `ok` inside a
  `# …` comment is a `pass` and cuts the comment: `# ok` is the `directive` `# ` and the `pass`
  `ok`.
- **`pragma`** (`pragma [+-][a-z]+`): case-sensitive, lower-case letters only; one space exactly.
- **`bailout`** and **`version`** (`bail out!.*`, `TAP version \d+`, `i` without `u`): only
  ASCII letters fold (no U+017F, Kelvin sign or dotless i). `.*` stops at every line terminator,
  U+2028 and U+2029 included.
- **`plan`** (`\b\d+\.\.\d+(?: +#.*)?`): the `\b` holds only at a digit run's first digit after a
  non-word character (`a1..2` has no plan; `1..2..3` is the plan `1..2`). The comment needs at
  least one plain space (U+0020; not a tab) before the `#`; `1..2#x` is the plan `1..2` and a
  `directive`.
- **`subtest`** (`# Subtest(?:: .*)?`, greedy): `: ` (colon and a plain space) takes the rest of
  the line; `# Subtest:x` is just `# Subtest`. Being greedy, it also matches across `pass` /
  `plan` / `bailout` tokens it overlaps (`# Subtest: ok`), with Prism's rematch.
- **`yamlish`** (`(^[ \t]*)---[\s\S]*?[\r\n][ \t]*\.\.\.$`, `m`, lookbehind): a `---` with only
  spaces and tabs before it on its line, `^` holding after `\n`, `\r`, U+2028 and U+2029 (so
  after `\r\n` too) and at a fragment's start; it isn't greedy, so a fragment's start counts as a
  line start (`ok{---…` after the `{` token). The lazy body ends at the first `\r` or `\n`
  followed by spaces/tabs and `...` at a line's end (`$` before any line terminator, U+2028
  included, or the end): the close's line break must be `\r` or `\n` (a `...` after U+2028 doesn't
  close), `....` doesn't close, `---\n...` (empty body) does, and a `---` that starts a longer run
  of dashes counts (`----` is `---` plus `-` in the body). The close is searched from the first
  candidate `---` only: the first close after it is also the first after any later `---`, so if
  there is none, no later `---` matches either.

## Planted bugs (recipe step 5)

Each one was planted on its own in a saved copy of the module and restored with `cp`. All were
caught:

| Bug                                                                      | Caught by                                       |
| ------------------------------------------------------------------------ | ----------------------------------------------- |
| plan: ` *#` instead of ` +#` (the optional group's backtracking)         | `plan[0]`, random input (all three)             |
| yamlish: `$` after `...` only before `\n` / `\r`, not U+2028 (line end)  | `yamlish[0]`, random input (all three)          |
| yamlish: `^` only after `\n` (not `\r`, U+2028; lookbehind edge)         | `yamlish[0]`, random input (all three)          |
| yamlish: the lookbehind's blanks read back past `from` (lookbehind edge) | `yamlish[0]` (Prism's tokenizer starts at 0)    |
| yamlish: the close searched from one character later (lazy body edge)    | `yamlish[0]`, random input (all three)          |
| bailout / version: the first letter in lower case only (case folding)    | `bailout[0]`, `version[0]`, random, real files  |
| bailout / version: only the first letter folds (case folding)            | `bailout[0]`, `version[0]`, random, real files  |
| bailout / version: found by the first letter's lower case (search start) | `bailout[0]`, `version[0]`, random, real files  |
| pass / fail: `}` also ends the body (character class)                    | `pass[0]`, random input (all three), real files |

## Growth

`scripts/growth.ts tap`: 0 of 506 inputs grow faster than 8x. Probed by hand (repeated to 4k,
16k and 64k characters; units mixing subtests with the tokens their `.*` overlaps, unclosed YAML
blocks after results, braces and subtests): ours is linear on all. Prism is quadratic on two, which
are in `test/parity/tap.test.ts` (`growth`):

| Unit (repeated)          | Prism 4k / 16k | Ours 4k / 16k / 64k |
| ------------------------ | -------------- | ------------------- |
| `"\n---\r"` (no close)   | 3.3 ms / 49 ms | 0.4 / 0.8 / 3.6 ms  |
| `"---\n...x\n"` (no `$`) | 1.0 ms / 24 ms | 0.2 / 0.4 / 2.4 ms  |

Prism's lazy `[\s\S]*?` scans from every `---` to the end; ours scans once per fragment (see the
`yamlish` note above).

Fixed on the way (linear in Prism, superlinear in a first version of ours): `bailout` and
`version` first searched for both cases of their first letter, and a case that doesn't occur
(no lower-case `b` in `BAIL OUT!\n` repeated) was a scan to the fragment's end on every fragment
after a match (each match leaves a new one): `"\r\n...Bail Out! x\n  ---\n …"` took 17 ms at
4k (Prism 1.2 ms). They now search for the word's last character that has no case (`!`, the
space after `version`), which stops at the next candidate. `BAIL OUT!\n` and `TAP VERSION 1\n`
are `growth` cases.

Inputs the growth search flagged on a busy machine (`#ok\r\n`, `_\nok`, `\n...\n  ---\n`,
`---\n\t...`, `# Subtest:`) are linear in both, measured again at 4k to 256k: one token per
few characters, where garbage collection decides the ratio (`#ok\r\n` at 256k: ours 70 ms, Prism
68 ms). `"  ---\n  stack: |\n    x\n  ..."` repeated is one YAML block over the whole text
(each `...` has `  ---` after it on its line, so only the last one closes): 256k, ours 71 ms,
Prism 38 ms, nearly all in YAML's grammar inside it.

## Speed

`scripts/check-language.ts tap` (108 files, 2.1M characters, most of them G-code: see below):
warm ours 21.2 ms, Prism 13 ms (ratio 1.63); cold 86.9 ms against 28.2 ms.

## For a reviewer

- `test/corpus/tap.txt` is empty: no TAP files on this machine (`*.tap` and files starting with
  `TAP version` searched in `/nix/store`, `/usr/share` and `~`). RosettaCode has no TAP. Of the
  100 files `github.json` lists, only 9 are TAP: most `.tap` files on GitHub are CNC G-code
  (and `tcllib.tap` is a Tcl package list). With Prism's fixtures, that is thin. Checked once by
  hand, not committed: TAP written by real producers on this machine (`node --test
--test-reporter=tap` with failures, YAML diagnostics, subtests and skips; vitest's `tap` and
  `tap-flat` reporters on this package's own suites; Perl's Test::More with subtests, TODO, SKIP
  and diag), each as is and with `\r\n` line breaks: 20 texts, all identical to Prism's tokens.
- The YAML inside a block is YAML's own grammar and suite; its speed on long blocks is YAML's.
