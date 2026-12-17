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
| number: `e+` accepted as well as `e-` (`1e+5` one number)                                     | `number[0]`, random input (all three)                |
| heredoc start: a header whose `)` lies past the fragment's end accepted                       | random input (all three)                             |

The case-folding bug was first caught by the real files only (the pieces had `0XaG`, which fails
either way); `0XFF`, `0xAb`, `0X1f` were added. The closing-tag order bug first survived: no tag
could occur at two places in a line's prefix; one-character tags (`@( )`, `@(-)`, `@(|)`,
`@(\t)`, quoted too) and lines such as `   x`, `- -`, `| |` were added, after which it is caught.
The `e+` bug first survived (a review's plant): nothing put `+` and a digit right after an `e`;
`1e+5`, `1.5E+3` and `1e+` were added.

Plants in the heredoc openers' search (`nextOpener`, see Growth) that are equivalent, and why:

- Going on to the next opener instead of stopping when a body would start past the fragment's
  end: a header's `)` and the line after it only move right as the `@(` does (a later `@(` inside
  a tag reaches the same `)`), so every later opener's body starts past the end too.
- Accepting a start tag whose `)` is one character past the fragment's end: that `)` would have
  to start the token after the fragment, and no token that exists when the heredoc patterns run
  starts with `)` there (comments and regexes start with `/` or `#`, strings with a quote, start
  tags with `@`, and a heredoc body starts a line, while a tag holds no line break).
- A body that would start right at the fragment's end (a CRLF cut after its CR) taken as a start:
  no closing tag fits in zero characters, so the heredoc fails either way (the code says -1).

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

After the fixes below, `check-language` at load 9 flagged `/a/mix*=>@((a)` LF (linear, but slow:
fixed with `memoizedAll`, below) and `a=>` (6 ms; 4.0, 16.4, 98 ms at 16k, 64k, 256k). A last
run at load 24 to 40 flagged 12 inputs, all at 15-17 ms (`,`, `1(`, `${f(1)}`, `@("a"/$uL) x` LF
CR LF, …). From 64k to 256k to 1M characters they grow like `,`, whose tokenizing is plainly
linear and which serves as the control there: `,` 18.8 → 152 → 820 ms, `@("a"/$uL) x` LF CR LF
54 → 222 → 1,515 ms, `${f(1)}` 39 → 329 → 1,253 ms, `@(EOT/n)` LF `Package['a'] -> Service['b']`
LF `--a` 67 → 215 → 1,107 ms. That is the machine's load (and the garbage collector), not growth.
The final run flagged only `@(a")@(a)` CR LF `\$x` (8 ms, 8.1x; Prism 10.6x): 11.4, 36, 201 and
743 ms at 16k, 64k, 256k and 1M characters, against `,` at 2.0, 12.5, 72 and 310 ms.

**Heredoc openers in a string/comment cascade** (found by a review, fixed): `@("#` repeated. Each
string `"#@("` swallows the start of a line comment, and each rematch calls the heredoc patterns
again on the rest of the text, which walked every `@(` (or `@("`) left in it, each failing (no
`)`): O(n) per rematch. The openers are now searched on the whole text and memoized
(`nextOpener`: the first opener at or after a position whose header closes, or whose header
line has a body). That is the same in a fragment: a header's `)`, and the line after it, only
move right as the `@(` does, so the first one found decides for the fragment (past its end, no
match). A short fragment (under 256 characters, the many tiny ones of the regex cascades below)
is still searched itself. The heredoc body's line scan records every line it passes from the
first on (`memoizedAll`): an unclosed heredoc after every line (`/a/mix*=>@((a)` LF repeated)
re-walked 64 lines per opener before reaching the memo (linear, but 22 ms at 4k against Prism's
2.6; now 4.2 ms, 7.1 ms at 16k, 29.5 ms at 64k).

| Unit (repeated) | Ours before, 4k → 16k | Ours now, 4k → 16k (64k) | Prism, 4k → 16k   |
| --------------- | --------------------- | ------------------------ | ----------------- |
| `@("#`          | 41.8 → 730 ms         | 5.7 → 12.6 ms (59 ms)    | 7.8 → 106 ms      |
| `@("#"`         | 50 → 916 ms           | 4.3 → 14.8 ms (67 ms)    | 8.2 → 123 ms      |
| `@('#`          | 174 → 3,402 ms        | 3.1 → 15.9 ms (75 ms)    | 1,086 → 70,232 ms |
| `@('#'`         | 115 → 2,378 ms        | 6.2 → 14.1 ms (72 ms)    | 1,404 → 89,781 ms |

(`@('#` is the same: the `'` is a tag character, so the tag runs to the end of the text, and no
`@(` closes.) "Ours before" are the review's figures. The four are growth tests now; with the
old matchers they fail (15x to 20x).

**Prism's rematch cascades** (recorded, not fixed): a regex or a block comment swallows the start
of a string, or a string the start of a regex or block comment (`= /'` repeated: the string
`'= /'` runs into the next regex token, whose rest is then matched again and gives a regex one
unit later, and so on), each rematch re-running the patterns before the cause on what changed.
The engine replays Prism's steps, so these stay superlinear; the tokens are compared with
Prism's in the test file (`CASCADES`).

| Unit (repeated)   | Ours 4k → 16k (64k)         | Prism 4k → 16k       |
| ----------------- | --------------------------- | -------------------- |
| `= /'`            | 38 → 797 ms (17.1 s at 64k) | 142 → 6,757 ms (48x) |
| `node /"`         | 15 → 218 ms (5.2 s)         | 51 → 2,383 ms (47x)  |
| `= /"#`           | 16 → 237 ms (5.3 s)         | 16 → 240 ms (16x)    |
| `#` LF `= /"`     | 32 → 508 ms (13.3 s)        | 65 → 2,925 ms (45x)  |
| `/*"{` (regex)    | 51 → 843 ms                 | 7,410 ms at 4k       |
| `"@(/*` (regex)   | 57 → 1,041 ms               | 4,084 ms at 4k       |
| `/*"@(` (regex)   | 51 → 884 ms                 | 4,015 ms at 4k       |
| `"/*/*` (comment) | 27 → 428 ms                 | 51 → 2,289 ms (45x)  |
| `/*'/*` (comment) | 25 → 468 ms                 | 69 → 2,552 ms (37x)  |

The review that found the last five called them cascades without a regex; the first three are
regex/string cascades all the same (`{/` and `(/` start a regex: `/*"{/` is one, and `"{/*"` the
string it swallows the start of). The last two have no regex: a block comment `/*'/*/` (its
`*/` is the next unit's `/*/`) swallows the start of a string, and a string the start of the
next comment. Timings from a machine at load 9 to 24: they vary by up to 2x between runs.

A profile of `= /'` at 16k puts the time in the engine's `matchGrammar` (Prism's algorithm), not
in a matcher (`/*"{`, `"/*/*`: the same). Prism grows about 37-48x for 4x the text there, ours
about 15-21x; ours is faster at every size measured from 16k on, and at 4k too except `= /"#`
(about equal).

## Speed

`check-language`: 145 files (GitHub and Prism's fixtures), 348,517 characters. At load 9: warm
16.9 ms against Prism's 12.9 ms (1.31x), cold 48 ms against 28 ms. The last run, at load 24 to
40: warm 46.4 against 43.7 ms (1.06x), cold 240 against 152 ms. The final run, at load about 25:
warm 33.8 against 20.7 ms (1.63x), cold 91 against 43 ms.

## Corpus

No RosettaCode language for Puppet, and no Puppet files on this machine (`*.pp`, `*.epp` searched
in /nix/store, /usr/share and ~): `test/corpus/puppet.txt` lists none. The corpus is the 132
GitHub files from `test/corpus/github.json` and Prism's 13 fixtures. Heredocs (especially quoted
ones with interpolation and unusual tags) and extended regexes are rare in it; the pieces cover
them.
