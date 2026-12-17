# Ignore

`src/languages/ignore.ts`, from `prism-ignore.js` (no other component changes it, no hook).
Prism's id is `ignore`; `gitignore`, `hgignore` and `npmignore` are the same grammar object
(the suite checks them as other names). Token types in Obsidian's order: `comment`, `entry`
(alias `string`) with `operator`, `regex` and `punctuation` inside. No pattern is greedy, so
there are no rematches and no rematch cascades; only `comment` has a flag (`m`).

## Prism quirks reproduced

- **A comment needs `#` in the first column** (`^#.*`, `m`): ` # x` is the entry `# x`, and `a#` is one entry. `^` holds after `\r`, U+2028 and U+2029 too, and `.*` stops at
  them, so `a<U+2028>#b` has a comment `#b`.
- **An entry runs from the first non-space to the last non-space of its line**
  (`\S(?:.*(?:(?:\\ )|\S))?`): `.*` takes the line and gives back to the last `\S`. Spaces inside
  stay in the entry (`a b` is one entry). Every `\s` counts as a space here (U+00A0, `\v`, `\f`,
  U+3000, BOM, U+1680), so `a<U+00A0>` ends before the U+00A0, and an entry never holds a line
  terminator.
- **Escaped trailing space**: when the last non-space is a `\` followed by a space (U+0020 only,
  `\\ ` is tried before `\S`), the entry takes that one space too: `a\  ` is `a\ ` plus one
  trailing space outside. `a\<TAB>` ends at the `\`.
- **A one-character entry**: when nothing but spaces follows the first `\S` on its line, the
  optional group is skipped and the entry is that character.
- **`!` is an operator only at the entry's start** (`^!` without `m`): inside, `^` is the start
  of the fragment, which is the whole entry because `operator` runs first. `a!` has no operator;
  `!!` has one. `*`, `**` (a third `*` starts a new token: `***` is `**` and `*`) and `?` are
  operators anywhere.
- **Bracket classes** (`(^|[^\\])\[[^\[\]]*\]`, lookbehind): a `[` at the fragment's start or
  after any character but `\`, then no brackets up to `]`. `[[a]` gives `[a]` (the first `[`
  fails at the second, which then starts the match); `\[a]` has none; `[]` is one. Because
  `operator` splits the entry first, `*[a]` and `![a]` give a `regex` that starts its own
  fragment (`^` holds there).
- `/` is `punctuation`, everywhere in an entry, including inside text that is no class.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                  | Caught by                                               |
| ------------------------------------------------------------------------------------ | ------------------------------------------------------- |
| entry's `.*` gives back only to the second character (backtracking off by one)       | `entry[0]`, random input (all kinds), other names       |
| a class's lookbehind character may lie before `from` (lookbehind edge)               | `entry[0] > regex[0]` (tokens can't show it: see below) |
| `\` followed by any whitespace extends the entry, not only a space (escape rule)     | `entry[0]`, random input (all kinds), other names       |
| a comment ends at `\n` only, not at `\r`, U+2028, U+2029 (line-terminator rule)      | `comment[0]`, random input (all kinds), real files      |
| `!` is an operator wherever the search starts (`^` without `m` read as the position) | `entry[0] > operator[0]`                                |

The two caught only by the matcher comparison are equivalent at the token level: Prism runs a
non-greedy pattern again on the fragment after a match, from its own start, where the matcher is
called with `from = 0`; a lookbehind before `from` or a `^` at `from > 0` never comes up in
tokenizing. The matcher tests still hold them to the regex. There is no case-folding rule to
plant (no `i` flag).

## Growth

`check-language`'s growth search flags 1 or 2 of 493 inputs per run, a different set each run,
all timer and GC noise at 4k/16k characters (5 to 13 ms): `"        a"` and `"\n!a\v"` in one
run, `"\na"` (ours 11.0x, Prism 1.2x) in the final one. `"\na"` by hand at 4k / 16k / 64k /
256k, two runs on a loaded machine: ours 17.0 / 55.8 / 132.3 / 622.3 and 1.2 / 7.2 / 47.9 /
367.4; Prism 9.5 / 17.3 / 94.0 / 501.0 and 1.1 / 15.1 / 90.0 / 410.9: one token per two
characters, both sides grow alike (allocation and GC), so it has no `growth` case (it would be
flaky at the helper's 10x). Probed by hand (best of 3, ms, built
package; `ours 4k / 16k / 64k / 256k`, Prism `4k / 16k / 64k`):

| Unit          | Ours                        | Prism               |
| ------------- | --------------------------- | ------------------- |
| `"        a"` | 0.44 / 0.67 / 0.71 / 3.03   | 0.05 / 0.06 / 0.14  |
| `"\n!a\v"`    | 2.19 / 2.11 / 14.92 / 74.31 | 2.85 / 1.87 / 14.12 |
| `"a#"`        | 0.13 / 0.51 / 1.28 / 6.99   | 0.03 / 0.07 / 0.26  |
| `"\n#"`       | 2.89 / 2.48 / 12.30 / 74.50 | 0.69 / 2.33 / 7.34  |
| `"[a"`        | 0.28 / 0.57 / 1.17 / 4.82   | 0.03 / 0.08 / 0.29  |
| `"\\[a]"`     | 0.16 / 0.75 / 1.05 / 4.21   | 0.03 / 0.06 / 0.28  |
| `"a\\ "`      | 0.06 / 0.22 / 0.98 / 3.24   | 0.02 / 0.04 / 0.14  |

All linear from 64k to 256k (~4x). Token-heavy units grow 6x to 9x from 64k to 256k on both
sides alike (allocation and GC: `*` ours 8.1 → 46.4, Prism 5.8 → 35.2; `!a\n` ours 20.6 → 96.1,
Prism 17.9 → 94.4; `[a]/` ours 5.3 → 43.6, Prism 6.9 → 31.0). Single long lines without many
tokens (`"        a"`, `"a#"`, `"[a"`) are 10x to 25x slower than Prism by a constant (Prism's
native regex scans against our per-character loops plus building the text index's line-end and
`#` tables) but linear.

No superlinear input was found, and no pattern is greedy, so there are no cascades to probe.
`test/parity/ignore.test.ts` keeps six `growth` cases as guards (the two flagged inputs, `#`
not at a line start, unclosed and escaped `[`, trailing escaped spaces).

One structural choice: `comment` goes on at the next line after a `#` that isn't at a line start
(no other `#` on that line can be), instead of trying every `#`.

## Speed

From `check-language` (347 files: 195 local, 150 GitHub, 2 Prism fixtures; 952,568
characters): `warmMs {"ours":25,"prism":13.1}`, ratio 1.92;
cold 55 ms against 29.4 ms (earlier runs: 1.81, 1.82, 2.03, 2.15 warm). Final growth search: 0 of 493.

The profile is dominated by the engine (`matchGrammar`, `finish`, token allocation: ~45%);
`entry` ~13%, `operator` ~8%. Ignore files are many short lines with one or two tokens each, so
per-token engine overhead is most of the cost; Prism's per-line regex work is very cheap here.
The warm ratio sits around 1.8 to 2.1 between runs.

## For a reviewer

- `entry`: the backward scan to the last non-space replaces `.*`'s give-back; the argument that
  this is exactly the regex's choice (every `\` is a `\S`, so the `\\ ` alternative can only hold
  at the last non-space) is in the comment above it.
- `regex`: after a failed candidate the next one is the `[` the body stopped at (if any), else
  the next `[` after the `]`; argued in the comment above it.
- No RosettaCode language exists for ignore; the real code is 195 distinct local ignore files
  (`.gitignore`, `.npmignore`, `.prettierignore`, `.dockerignore`, `.eslintignore`,
  `.hgignore`, `*.gitignore` templates from `~/Repos` and `/nix/store`, deduplicated by content,
  those using `!`, `[...]`, `**`, `?` or `\ ` first) and 150 GitHub files.
