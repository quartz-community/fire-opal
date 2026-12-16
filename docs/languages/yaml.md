# YAML

`src/languages/yaml.ts`: prism-yaml.js as Obsidian loads it (`yaml`, `yml`). No other component
modifies it, and it has no hook and no inside grammars: twelve token types, all top level.

## Prism's patterns and what they need

Five patterns (`scalar` and the values `datetime`, `boolean`, `null`, `string`, `number`) share
a lookbehind `[…]\s*(?:\s PROPS [ \t]+)?`, and `key` has `(?:^|[…])[ \t]*(?:PROPS[ \t]+)?`, where
PROPS is a tag and/or an anchor (`!tag &anchor`, `&anchor !tag`). Reproduced from the regexes:

- **PROPS can only end before a space or tab.** Every use of PROPS is followed by `[ \t]+`, and no
  tag or anchor character is a space, so of all the ends the regex can backtrack to, only the
  longest runs can succeed: the matcher lists those (`tagEnds`, in the regex's order: `!<…>`,
  `!handle!suffix`, `!suffix`, `!`) and tries the anchor/tag that may follow before going without it.
- **The value lookbehind's `\s*` gives back one space** for `\s PROPS`: the value is tried at the
  first non-space, then PROPS there. Giving back more leaves a space where PROPS would start.
- **A plain key can only end at the end of its loop**: `(?=\s*:\s)` can't hold where another turn
  of `(?:[ \t]*(?:(?![#:])P|:P))*` follows (a `:` there is followed by a non-space).
- **Values give back nothing useful**: every quantifier in `datetime` and `number` that could give
  back leaves a digit, `.`, `:`, a letter, a sign, or blanks before `Z`/a sign, all of which the
  value lookahead `[ \t]*(?:$|,|\]|\}|#)` rejects. So each alternative is computed once, greedily,
  and checked with the lookahead (the fuzz checks this).
- `i` without `u` folds ASCII only (`.Inf`, `NULL`, `0X1F`); without `u` a surrogate half is a
  character of its own, so the key classes reject astral characters (emoji) entirely.
- `.` (in `\\.`, `#.*`, `%.+`) stops at U+2028/U+2029, but `[^\r\n]` (block scalar lines, quoted
  string bodies) doesn't, and `\r?\n|\r` only knows `\r` and `\n`; the value lookahead's `$`
  (m flag) holds before U+2028 too.
- `key` has no `m` flag (`^` is the text's start), `directive` and the values do.
- **Leftmost lookbehind inside PROPS.** An anchor may hold `:` and `#` (`&a:"x"#b`): in
  `: &a:"x"#b "y"`, `:"x"` followed by `#` is a string value on its own, but the regex's leftmost
  match starts at the first `:` and takes `"y"` with `&a:"x"#b` as PROPS. The backward search (below)
  checks the lookbehinds whose PROPS hold the one it found.

## Speed and growth

- `scalar` and the greedy `string` are found from what follows their lookbehind (`|`/`>`, a
  quote, by `nextOccurrence`) walking back over the only shapes the lookbehind can have (`\s*`,
  or `\s+X[ \t]+`, `\s+X[ \t]+Y[ \t]+` with X, Y runs of non-spaces), then checked forward
  exactly. Scanning forward for `[:\-,[{]` at every greedy rematch made the string pattern the
  slowest part (2.0x Prism overall before, 1.4x after; 2.6x before the `key` changes below).
- `key` first finds the next `:` followed by a space: a key needs one, and a plain key ends where
  the spaces before it start and holds no line break; a candidate that can't reach it isn't
  scanned. The plain loop's end (with its lookahead) is memoized per position after 64 steps.
- Quoted string bodies are memoized (`yaml-dq`, `yaml-sq`). The two memos must stay apart: an
  unclosed `"` scan records -1 at the positions it passes, and a `'` string inside them ends at
  its own quote (`- "xxx… , 'yyy…'`).

Growth: `scripts/growth.ts` found nothing (0 of 608 inputs). Prism is quadratic where each `-`,
`:` or `,` in a long line starts a key that scans to the end of the line and fails; ours is
linear there (in `test/parity/yaml.test.ts`). 16k -> 64k characters:

| unit            | ours (ms)  | Prism (ms)  |
| --------------- | ---------- | ----------- |
| `a-`            | 0.9 -> 4.1 | 284 -> 4601 |
| `a:b`           | 1.0 -> 6.3 | 142 -> 2320 |
| `- - a`         | 0.7 -> 2.9 | 114 -> 1826 |
| `1-`            | 1.2 -> 5.0 | 285 -> 4599 |
| `- 2001-01-01 ` | 0.8 -> 3.2 | 131 -> 2131 |

Speed (check-language, 260 files, 804k characters):
`{"coldMs":{"ours":62.6,"prism":37},"warmMs":{"ours":33.5,"prism":22.8},"warmRatio":1.47}`.
Inputs made of nothing but quotes (`'` repeated) are linear but slower than Prism in absolute
terms (16k characters: 5 ms against 0.1 ms): each quote is a candidate looked up and walked back
from.

## Planted bugs (recipe step 5)

Each caught by the suite (then restored):

1. Escape rule: `\\.` accepting U+2028 after the backslash (quoted keys and strings): caught by
   `key[0]`, `string[0]` and random input.
2. Line terminators: block scalar lines ending at U+2028 (`[^\r\n]` takes it): caught on random
   input.
3. Lookbehind edge: `directive` walking back past `from` to an earlier line start: caught by
   `directive[0]`.
4. Case folding: `.inf`/`.nan` compared case-sensitively: caught by `number[0]` and random input.
5. Backtracking: a tag `!h!` with nothing after the second `!` not falling back to `!h`
   (`(?:[a-zA-Z\d-]*!)?` given back): caught by `tag[0]` after adding pieces.
6. Leftmost lookbehind: dropping the check for a lookbehind whose PROPS holds the value found:
   survived at first; caught by `string[0]` after adding the `&a:"x"#b` pieces.
7. Memo: both quoted-string body scans sharing one memo (`yaml-q`): survived at first (memos are
   used only on texts of 256 characters or more, and record only after 64 steps, so random input
   never reached them); caught on random input after adding the long quoted pieces
   (`- "xxx… , 'yyy…'` with 70-character bodies, and a 70-character `z: 1` filler).
8. Character class: the character after a key's `:` tested as ASCII whitespace instead of `\s`;
   `^` of `key` tried at `from`; the value lookahead's `$` not holding before U+2028; a block
   scalar continuation line accepting an empty rest of line; the memoized plain-key branch not
   checking `(?=\s*:\s)`; the long-key prefilter rejecting a line break before the `:`; `KEY_BEFORE`
   without its `?`: each caught (independent review).

Equivalent (not a bug): trying the bare tag before `tag [ \t]+ anchor` in PROPS. After a tag
followed by an anchor, what follows the bare tag is the anchor's `*`/`&`, which no key, value or
indicator starts with.

Equivalent too (independent review, both survived the suite):

- In `searchBack`'s inner check, trying only the nearest lookbehind before the run that holds the
  value found (`lookbehindsBeforeRun(…).slice(-1)`, which drops `two` whenever `one` exists). If
  `two` succeeds, its PROPS is `X [ \t]+ Y` with the value after Y, and `one` is X's last
  character. From `one`, `\s*` reaches Y, which starts with `!` or `&` (not a quote, `|` or `>`), so
  PROPS is tried at Y: Y's only end followed by a blank is the end of its run (the same end `two`
  used), and what follows it is the value, so `one` finds the same match. When `one` doesn't
  exist, `slice(-1)` keeps `two`. (`: !t &a:"x"#b "y"` and variants agree with Prism either way.)
- In `afterLookbehind`, dropping the `w > s + 1` guard (the `\s` before PROPS). Its only caller is
  `searchBack`, whose candidates either have `\s+` before their PROPS run (`one`, `two`), or are
  `direct`, whose first non-space is the `j` found (a quote, `|` or `>`, never `!` or `&`). The
  guard never decides; it stays as the regex's literal reading.

## For a reviewer

- The "max-only" arguments (PROPS, plain-key loop, values) are proofs in comments, backed by the
  fuzz (an extra 300,000-case run with 24 pieces per input found nothing) rather than a full
  backtracking engine. They're the parts to read most carefully.
- `searchBack` (scalar, string) relies on the shape of the lookbehind; the ordering argument (the
  first success, plus the lookbehinds whose PROPS hold it, is the leftmost) is in its comment.
- No shared files changed.
