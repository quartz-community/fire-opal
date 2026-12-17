# HSTS

`src/languages/hsts.ts`, from `prism-hsts.js` (Strict-Transport-Security header values; no other
component changes it, no hook). Token types in Obsidian's order: `directive` (alias `property`,
`\b(?:includeSubDomains|max-age|preload)(?=[\s;=]|$)` with `i`), `operator` (`=`),
`punctuation` (`;`). None is greedy and none has an inner grammar, so there are no rematches;
each pattern runs on the fragments between the tokens found before it.

## Prism quirks reproduced

- **Case folding is ASCII only** (`i` without `u`): `MAX-AGE` and `IncludeSubdomains` are
  directives, but no non-ASCII character folds to a letter of a name: `includeSubDomaİns`,
  `includeSubDomaıns`, `includeſubDomains` (ſ) and a leading `İ` or `ı` are not.
- **`\b` before the name looks before the fragment's search position**: a name after a `\w`
  (`xpreload`, `_max-age`) is no directive, and the names' first letters (`i`, `m`, `p`) are all
  `\w`, so `\b` there means "no `\w` before". A `-` before is fine (`--max-age=1`).
- **The lookahead takes any `\s`** (U+00A0, U+2028, `\v`, BOM, U+3000, …), `;`, `=` or the end of
  the fragment: `preload` at the end of a text or right before a `;` token is a directive;
  `max-agex`, `max-age-`, `max-age:` and `preloads` are not, nor is a name before a C0 control
  that `\s` leaves out (U+0000–0008, U+000E–001F: `preload\u0001`, `max-age\u0008`). Since `=` and `;` are tokenized after
  `directive`, the "end" that the lookahead sees is the end of the whole text, never a token's
  start.
- Values (`31536000`), quotes and header names stay plain text; only `=` and `;` are tokens.

The matcher jumps from one candidate first letter (`i`, `m`, `p`, either case: at most one name
can start at a position) to the next and compares the name ASCII-case-insensitively. `=` and `;`
are `literal` (`indexOf`): the patterns aren't greedy, so each fragment is searched once.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                                       | Caught by                                      |
| ----------------------------------------------------------------------------------------- | ---------------------------------------------- |
| lookahead accepts only space, `\n` and tab instead of every `\s` (line-terminator rule)   | `directive[0]`, random input (all three kinds) |
| `$` alternative dropped: a name at the end of the text isn't a directive (lookahead edge) | `directive[0]`, random input (all three kinds) |
| `\b` checked only from `from` on, not before it (lookbehind edge)                         | `directive[0]`                                 |
| case folding by `toLowerCase` (İ folds to `i`) (case-folding rule)                        | `directive[0]`, random input (all three kinds) |
| case folding by `toUpperCase` without the ASCII guard (ı to `I`, ſ to `S`)                | `directive[0]`, random input (all three kinds) |
| lookahead also accepts the C0 controls outside `\s` (`d < 0x20 \|\| isSpace(d)`)          | `directive[0]`, random input (all three kinds) |

The `toLowerCase` plant first survived: the only `İ` pieces were at a name's start, where the
first-letter table rejects every non-ASCII character before folding. Pieces with `İ`/`ı` inside
a name (`includeSubDomaİns`, `prİload`) catch it. The C0 plant (from review) also first survived:
the pieces had no control characters other than `\t`–`\r`; U+0000, U+0001, U+0008, U+000E,
U+001F alone and after each name catch it. There is no backtracking to plant a bug in: the
alternatives can't overlap (different first letters) and nothing is quantified.

## Growth

`check-language`'s growth search: 0 of 487 inputs grow faster than 8x. Nothing is greedy, so
Prism has no rematch cascades here. Repeat units probed by hand (ms, best of 3, built package
against Prism, 16k / 64k / 256k / 1M characters):

| Unit               | Ours                     | Prism                     |
| ------------------ | ------------------------ | ------------------------- |
| `a`                | 0.1 / 0.3 / 1.6 / 4.7    | 0.0 / 0.1 / 0.4 / 0.6     |
| `m`                | 0.2 / 0.7 / 1.6 / 6.9    | 0.0 / 0.0 / 0.2 / 0.6     |
| `max-agex `        | 0.5 / 0.4 / 1.8 / 8.1    | 0.0 / 0.1 / 0.3 / 1.1     |
| `includeSubDomain` | 1.0 / 0.5 / 1.8 / 7.4    | 0.0 / 0.1 / 0.3 / 1.3     |
| `max-age=1; `      | 1.6 / 3.7 / 15.6 / 120.1 | 1.6 / 2.7 / 30.3 / 102.3  |
| `=`                | 1.1 / 7.5 / 49.2 / 276.5 | 1.7 / 10.4 / 68.6 / 354.0 |
| `;`                | 1.1 / 6.7 / 56.6 / 253.0 | 1.6 / 8.5 / 55.7 / 399.6  |
| `a=b;\n`           | 0.9 / 6.0 / 32.5 / 276.0 | 1.1 / 7.8 / 52.3 / 232.8  |

All linear in the text (the token-dense units grow a little faster than 4x per 4x at 1M in both,
from allocation and garbage collection). Text without tokens is scanned at a few nanoseconds per
character against irregexp's sub-nanosecond scan, but linearly. A later gates run (machine under load) flagged `;` (29x, 12 ms) and `==`
(10.4x; Prism 12.3x) for review; timed by hand (best of 7, 4k / 16k / 64k / 256k) they match
Prism: `;` 0.44 / 2.0 / 9.6 / 91.5 against 0.52 / 2.5 / 13.3 / 142.4, `==` 0.47 / 2.2 / 10.0 /
105.3 against 0.46 / 2.2 / 13.5 / 100.1. An independent review (14 units up to 256k) found the
same: nothing superlinear. No `growth()` cases: nothing
was fixed.

## Speed

`check-language` (57 files, 722,879 characters): warm ours 4.1 ms, Prism 2.8 ms (1.47x); cold
16.7 ms against 15.9 ms. A first version (`oneOf` for `=`/`;`, a holey array for the first-letter
lookup) ran at 3.4x; `indexOf` for the single characters and a `Uint8Array` table brought it
under 2x.

## For a reviewer

- **The corpus is thin and mostly not HSTS.** There is no RosettaCode language, no GitHub entry
  in `test/corpus/github.json`, and only Prism's fixtures contain bare HSTS values. The 54 local
  files are every distinct file under 60 KB on this machine that contains
  `Strict-Transport-Security` (NixOS modules, Go/undici/Lua header tables, cups' `http.h`, ASP.NET
  docs, a Caddyfile) plus Apache's `httpd*.conf`, nginx and cups `mime.types`, and NixOS web-app
  modules with `max-age=`: real text dense in `=`, `;` and the names, but configurations rather
  than header values.
