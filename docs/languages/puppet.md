# puppet

`src/languages/puppet.ts`: prism-puppet.js as Obsidian loads it. No other component modifies it
and it has no hook; the effective grammar (`scripts/dump-grammar.ts puppet 3`) is prismjs 1.30.0's
file. It requires no other language. No shared file changed apart from `registry.ts` (generated).

Greedy: `heredoc[1]` (an unquoted heredoc's body), `multiline-comment`, `regex`, `comment`,
`string`. Everything else runs on the text between tokens. Only `number` has a flag (`i`, no `u`:
ASCII folding only). The `interpolation` patterns (shared by a quoted heredoc's body and a
double-quoted string, one array in Prism and ours) hold Puppet again: `${…}` is tokenized with
`short-variable`, `delimiter` and then all of Puppet (`rest`).

## Prism quirks reproduced

- **Heredoc bodies** (`heredoc[0]` quoted tag, not greedy, with interpolation; `heredoc[1]`
  unquoted tag, greedy, no interpolation). The lookbehind is the whole header: `@(`, the tag
  (`[^"\r\n\/):]+`: spaces, `|`, `-`, `@`, `(`, `#`, U+2028 are all tag characters), the optional
  `/flags` (`[nrts$uL]*`), `)`, the rest of the line and its CR, LF or CRLF. A header line that
  ends in U+2028/U+2029 or the end of the text has no body. The body is lazy: at each line start
  the closing tag is tried (`[ \t]*(?:\|[ \t]*)?(?:-[ \t]*)?TAG`), then the whole line is taken,
  which must end in CR or LF (a line ending in U+2028 stops the body; the closing tag may still be
  on that line). The tag need not end its line (`EOTX` closes `EOT`). Because a tag may itself
  start with blanks, `|` or `-`, the regex's order decides which occurrence closes it: each
  `[ \t]*` longest first, each optional group taken before it is skipped (`@( )` closed by the
  line `   x` ends after the third space, not the first).
- The body's `punctuation` `(?=\S).*\S(?= *$)` has no `m` flag: only U+0020 may follow its last
  `\S`, so it is the last line of the token, from its first non-space character to its last
  character that isn't U+0020 (a trailing tab or U+00A0 there: no punctuation at all).
- `heredoc[2]` (the start tag `@("tag"/flags)`) has a `punctuation` `(\().+?(?=\))`: the tag
  after the first `(` up to the next `)` at least two characters on (in `@(()` it is the inner
  `(`).
- `regex`'s lookbehind `(?:\bnode\s+|[~=\(\[\{,]\s*|[=+]>\s*|^\s*)` (no `m`: `^` is the start of
  the whole text). Every alternative ends in `\s*`/`\s+`, which takes every space up to the `/`, so
  the last non-space character before a `/` decides; it has to lie at `from` or later (`^` needs
  `from` 0). `nodes /a/` and `node/a/` aren't regexes; `anode /a/` isn't either (`\b`). The body
  takes line breaks; the first unescaped `/` closes it (never empty: `//` is no regex). Then
  `[imx]+\b` or `\B`: `/a/x2` and `/a/ab` fail, `/a/_` fails (`_` is a word character).
  `extended-regex` (inside) needs exactly one `x` among the flags (`/a/xx` no) and holds `#.*`
  comments.
- `string` `(["'])(?:\$\{…\}|\$(?!\{)|(?!\1)[^\\$]|\\[\s\S])*\1`: the units start with different
  characters, so the first unescaped quote of the kind closes it, except inside `${…}`, which holds
  anything but `}` outside quoted parts (`"${'}'}"` is one string). A `${` without its `}`, or with
  nothing inside (`"${}"`), fails the string at that quote; the next quote of either kind is then
  tried (`"${x"` → the string is nothing at `"`, and Prism moves on).
- `interpolation[0]` `(^|[^\\])\$\{(?:[^'"{}]|\{[^}]*\}|…)+\}`: one level of braces, quoted parts
  (`${a['}']}`); `\${x}` is not one. Its `^` is the fragment's start. `short-variable` is the name
  right after `${` unless the word is followed by `(` (`${f(1)}` has a `function` instead).
- `variable` and `interpolation[1]`: `$` then `(?:::)?\w+(?:::\w+)*`: a trailing `::` is given
  back (`$x::` is `$x`), a leading `::` without a word fails (`$::` nothing).
- `attr-name` `(?:\b\w+|\*)(?=\s*=>)`: a whole word or `*` before `=>` (line breaks between count).
- `function`: `.name` (not `.1`), the listed names as whole words, or any word not starting with a
  digit right before `(` (no space: `foo (` is not).
- `number` `\b(?:0x[a-f\d]+|\d+(?:\.\d+)?(?:e-?\d+)?)\b` (`i`): `0X1f` and `1E5` too; the fraction
  and exponent are given back when no `\b` follows (`1.5x` → `1`, `1e5x` → nothing, `0x1g` →
  nothing).
- `operator`: `~` alone isn't one (only `~>`), `<<|`, `|>>`, `<-`, `<~`, `<|`; `and`/`in`/`or`
  as whole words only.

## Planted bugs

Each planted alone, the parity suite run (`npx vitest run test/parity/puppet.test.ts`), restored
from a copy:

| Bug                                                                                           | Caught by                                            |
| --------------------------------------------------------------------------------------------- | ---------------------------------------------------- |
| number: fraction not given back when no `\b` follows (`1.5x` → nothing; backtracking)         | `number[0]`, random input (all three), real files    |
| regex: the `[~=([{,]` lookbehind character allowed one before `from` (lookbehind edge)        | `regex[0]`                                           |
| heredoc: U+2028 accepted as a line break between body lines (line-terminator rule)            | `heredoc[0]`, `heredoc[1]`, random input (all three) |
| number: `0X` not accepted, only `0x` (case folding)                                           | `number[0]`, random input (all three), real files    |
| heredoc: closing tag's `[ \t]*` tried shortest first (backtracking order)                     | `heredoc[0]`, `heredoc[1]`, random input (all three) |
| string: `${}` accepted as an interpolation (zero units; the `+` rule)                         | `string[0]`, random input (all three)                |
| heredoc in a fragment: closing tag read past the fragment's end (the `limit` in `heredocEnd`) | survives (see below)                                 |

The case-folding bug was first caught by the real files only (the pieces had `0XaG`, which fails
either way); `0XFF`, `0xAb`, `0X1f` were added. The closing-tag order bug first survived: no tag
could occur at two places in a line's prefix; one-character tags (`@( )`, `@(-)`, `@(|)`,
`@(\t)`, quoted too) and lines such as `   x`, `- -`, `| |` were added, after which it is caught.

The last one survives, and is kept as written: `heredocEnd` finds the closing line on the whole
text (memoized) and then reads the tag again inside the fragment, because a fragment's end can
cut the first occurrence the regex's order picks while a later choice still fits. It only differs
when a fragment ends inside a closing line's blank/`|`/`-` prefix at a token that the tag itself
runs into, with the tag also matching earlier in that prefix: a token there starts with `#`,
`/`, a quote or `@(`, and the earlier occurrence would have to contain the same character before
it (where it would have started that token itself). Neither random input nor real code reaches
it; the code follows the regex either way.

## Growth

`scripts/growth.ts puppet 8 400`: first 11 of 657 inputs grew faster than 8x, all of them a
repeated `@(`. A tag's characters include `@` and `(`, so at every `@(` the start tag pattern
(`heredoc[2]`, and the body patterns) read the same run of tag characters to the end of the text,
as Prism does (`@(` at 16k characters: Prism 228 ms, 17x for 4x the text). The run is memoized
now (on the text a fragment is part of); after that, 0 of 657.

A later run of `check-language` under heavy load (load average 23) flagged 12 inputs at 5-18 ms
(`{/b/`, `"\${x}"${x}`, `node /a/@("EOT"/tn)` + LF, …). Each grows about 4x or less from 16k
to 64k characters (`{/b/`: 7.7 → 36 ms; `"\${x}"${x}`: 10.7 → 20.5 ms; the heredoc one: 18 →
46 ms): timer noise at a few milliseconds, not growth. The final run flagged only `$x` (15 ms,
13.5x); repeated to 64k, 256k and 1M characters it takes 48, 140 and 419 ms.

By hand (4k → 16k characters, ours and Prism, ms):

| Unit (repeated) | Ours              | Prism              |
| --------------- | ----------------- | ------------------ |
| `@(`            | 2.3 → 8.8 (3.9x)  | 13.2 → 228 (17x)   |
| `"${'`          | 4.2 → 12.7 (3.0x) | 18.0 → 285 (16x)   |
| `@(a)` LF `#`   | 3.7 → 16.1 (4.4x) | 729 → 47,836 (66x) |
| `"#`            | 1.5 → 6.0 (3.9x)  | 6.0 → 74.5 (12x)   |

These and the other linear cases found (unclosed heredocs of one or two tags, strings whose `${`
holds an unclosed quote, strings ending in a backslash, strings swallowing comment openers) are in
`test/parity/puppet.test.ts`.

**Prism's rematch cascades** (recorded, not fixed): a regex swallows the start of a string, or a
string the start of a regex (`= /'` repeated: the string `'= /'` runs into the next regex token,
whose rest is then matched again and gives a regex one unit later, and so on), each rematch
re-running the patterns before the cause on what changed. The engine replays Prism's steps, so
these stay superlinear; the tokens are compared with Prism's in the test file.

| Unit (repeated) | Ours 4k → 16k (64k)         | Prism 4k → 16k       |
| --------------- | --------------------------- | -------------------- |
| `= /'`          | 38 → 797 ms (17.1 s at 64k) | 142 → 6,757 ms (48x) |
| `node /"`       | 15 → 218 ms (5.2 s)         | 51 → 2,383 ms (47x)  |
| `= /"#`         | 16 → 237 ms (5.3 s)         | 16 → 240 ms (16x)    |
| `#` LF `= /"`   | 32 → 508 ms (13.3 s)        | 65 → 2,925 ms (45x)  |

A profile of `= /'` at 16k puts the time in the engine's `matchGrammar` (Prism's algorithm), not
in a matcher. Prism grows about 45x for 4x the text there, ours about 15-21x; ours is faster at
every size measured (except `= /"#`, about equal).

## Speed

`check-language`: 145 files (GitHub and Prism's fixtures), 348,517 characters; warm 19.1 ms
against Prism's 14.3 ms (1.33x), cold 61 ms against 26.6 ms.

## Corpus

No RosettaCode language for Puppet, and no Puppet files on this machine (`*.pp`, `*.epp` searched
in /nix/store, /usr/share and ~): `test/corpus/puppet.txt` lists none. The corpus is the 132
GitHub files from `test/corpus/github.json` and Prism's 13 fixtures. Heredocs (especially quoted
ones with interpolation and unusual tags) and extended regexes are rare in it; the pieces cover
them.
