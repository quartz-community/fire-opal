# go-module

`src/languages/go-module.ts`, from `prism-go-module.js` (alias `go-mod`; no other component
changes it, no hook). Token types in Obsidian's order: `comment` (the only greedy one, and the
first, so nothing is ever rematched), `version`, `go-version`, `keyword`, `operator`,
`punctuation`.

## Prism quirks reproduced

- **No backtracking choices anywhere**: each quantifier is followed by something its own class
  can't supply (digits before a `.`, blanks before a keyword letter, `\s+` before a digit,
  `[-+.\w]*` before a lookahead that rejects every one of those characters). So the first try at
  a start is the only possible match, and the matchers take each run whole.
- **`version`**: `^` has no `m` flag, so a `v` at a line start other than the text's is a
  version only after a `\s` (the line break itself counts). The lookbehind and the lookahead
  are `[\s()[\],]` (any `\s`, U+00A0 and U+2028 included). A suffix (`-pre`, `+incompatible`)
  runs over `[-+.\w]`; if what follows it is not a separator, there is no version at all (Prism
  can't back off to the bare `v1.2.3`): `v1.2.3-a/b`, `v1.2.3é`, `v1.2.3.4` are plain text. `V`
  is never a version (no `i` flag).
- **`go-version`**: `((?:^|\s)go\s+)` with `^` at the text's start only; `\s+` crosses line
  breaks (`go\n1.21` is a go-version). Two or three parts (`1.21.0.4` gives `1.21.0`, `1.` none);
  no boundary after it (`go 1.2rc1` gives `1.2`). `toolchain go1.21.0` has none (no space after
  `go`).
- **`keyword`**: `^` with `m` (after `\n`, `\r`, U+2028, U+2029), then only spaces and tabs
  (not `\v`, U+00A0), and a `\b` after the word (`modules`, `go_` are not keywords). In a
  fragment between tokens, `^` holds at the fragment's start (as in Prism).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                           | Caught by                                           |
| --------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `version` backs off to `v1.2.3` when its suffix is followed by a non-separator (backtracking) | `version[0]`, random input (all three kinds), alias |
| `version`'s lookbehind character allowed one before `from` (lookbehind)                       | `version[0]` only                                   |
| `comment` ends only at `\n` (line-terminator rule)                                            | `comment[0]`, random input (all three kinds), alias |
| `V1.2.3` accepted as a version (case folding)                                                 | `version[0]`, random input (all three kinds), alias |
| `keyword`'s blanks take `\v` and U+00A0 (class)                                               | `keyword[0]`, random input (all three kinds), alias |
| `keyword`'s `^` misses line starts after U+2028/U+2029 (line terminator)                      | `keyword[0]`, random input (all three kinds), alias |
| `go-version` takes two parts only (`{1,2}` not greedy)                                        | `go-version[0]`, random input, alias, real files    |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs
on its fragment from 0, so `from` never lies after a usable lookbehind character. go.mod has no
escapes (no strings), so there was no escape rule to plant.

## Growth

`check-language`'s growth search: 0 of 511 inputs grow faster than 8x. With one greedy pattern
that comes first, there are no rematch cascades. Probed by hand (ms, best of 3, tsx, ours /
Prism at 4k / 16k / 64k characters): all linear in both.

| Unit           | 4k        | 16k       | 64k        |
| -------------- | --------- | --------- | ---------- |
| `go `          | 2.3 / 1.2 | 1.9 / 2.3 | 8.7 / 11.7 |
| `go\n`         | 2.0 / 0.3 | 2.4 / 1.0 | 9.8 / 7.4  |
| `( v1.2.3-a.b` | 1.0 / 0.6 | 1.4 / 0.8 | 4.4 / 2.3  |
| `// v1.2.3\n`  | 0.6 / 0.1 | 2.8 / 0.4 | 4.2 / 1.6  |
| ` go 1.2.3`    | 0.4 / 0.2 | 1.3 / 0.7 | 6.3 / 4.0  |
| `v1.v1.2.3`    | 0.1 / 0.0 | 0.4 / 0.0 | 2.3 / 0.2  |

Others probed (`//`, `v1.2.3-`, `v1.2.3+a`, `go 1.`, ` v1.2.3x`, `\n  \t`, `require v`,
`go go`): linear, under 3 ms at 64k. On texts with few or no tokens Prism's single failing regex
run is faster than our loops; both linear. No growth case was added (nothing was superlinear,
nothing to fix).

## Speed

`check-language` (187 files, 243,665 characters): cold ours 28.3 ms / Prism 13.1 ms, warm
4.2 / 3.2 ms (ratio 1.31). Final run: cold 56.8 / 22.0 ms, warm 5.6 / 4.3 ms (ratio 1.29).

## For a reviewer

- RosettaCode has no go.mod. The corpus is 150 GitHub `go.mod` files, Prism's fixtures and 31
  local ones (distinct contents, from Go's source tree in `/nix/store`, nixpkgs' `pam_ussh`,
  wuffs, breakpad, nvim-dap-go): `test/corpus/go-module.txt`.
- `version` and `go-version` jump to each `v` / `go` with `nextOccurrence` and check the one
  character before it; `keyword` walks line starts with `nextLineEnd`.
