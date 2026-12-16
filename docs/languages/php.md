# php

`src/languages/php.ts`: prism-php.js as Obsidian loads it, changed by prism-php-extras.js
(`this`, `global` and `scope` before `variable`), prism-javadoclike.js (`doc-comment` before
`comment`) and prism-phpdoc.js (phpdoc inside doc comments, as `rest`). Token types in
Obsidian's order (`scripts/dump-grammar.ts php 3`). Prism has no alias for `php`.

The grammar has 68 patterns (with the inside grammars, each counted once), 30 of them greedy. Inside grammars: the
heredoc and nowdoc delimiters, the attribute's content (a subset of PHP that shares PHP's
`comment`, `string`, `constant`, `number`, `operator` and `punctuation` pattern objects, as
prism-php.js does), the `\` punctuation of qualified names, `scope`'s inside, and phpdoc.
`interpolation` (in double-quoted strings and heredocs) has PHP itself inside (the suite stops
there). phpdoc is not a registered language here (Prism has it as `phpdoc`, nobody fences it);
its patterns are tested inside PHP's doc comments. `doc-comment` reuses JavaScript's matcher
(the regex is javadoclike's, the same in both) and phpdoc's `keyword` reuses jsdoc's `tagKeyword`
(javadoclike's regex): no shared file changed.

## Two ways to tokenize

prism-php.js's before-tokenize hook runs only if the code contains `<?` (`/<\?/.test(env.code)`)
and then calls markup-templating's `buildPlaceholders`, which only acts under the id
(`env.language === 'php'`):

- **`php` with `<?` in the code**: each PHP block becomes a placeholder (`___PHP0___`), the code
  is tokenized as markup, and each block is put back as a `php` token (alias `language-php`)
  tokenized with this grammar (markup-templating.ts's helpers, unchanged). Markup is used even
  if the pattern finds no block (a `<?` whose block has an unclosed quote).
- **otherwise** (no `<?`): the grammar on the whole code, so `delimiter` (`^<\?…` / `\?>$`)
  only applies at the very start and end.

The placeholder pattern (`phpTags`, a stateful matcher per code, called by `buildPlaceholders`
with ascending `from` as `String.replace` with `g` does) is
`<\?(?:[^"'/#]|\/(?![*/])|("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|(?:\/\/|#(?!\[))(?:[^?\n\r]|\?(?!>))*(?=$|\?>|[\r\n])|#\[|\/\*(?:[^*]|\*(?!\/))*(?:\*\/|$))*?(?:\?>|$)`:
from each `<?`, parts up to the first `?>` between parts, or the end of the code. Each part
matches one way (strings and block comments skip a `?>` inside them, line comments stop before
it, a block comment may run to the end), so the lazy loop is a scan; only a quote that is never
closed stops it, and then that `<?` has no block and the search moves on to the next `<?`. The
scan from a position ends the same wherever it started, so long scans are remembered (a memo per
code: the text index only exists inside a tokenize). `test/parity/php.test.ts` compares it with
Prism's regex directly (random and long random input).

## Prism quirks reproduced

- **Heredoc labels compare with the `i` flag.** `<<<(?:"([^"]+)"…\1;|([a-z_]\w*)…\2;)` has `i`,
  so the backreference compares case-insensitively: `<<<EOT` closes at `eot;`. A backreference
  folds by Canonicalize (`toUpperCase` when that is one code unit, never non-ASCII onto ASCII),
  which is wider than `[a-z]` with `i`: `<<<"é"` closes at `É;`, `<<<"µ"` (U+00B5) at `μ;`
  (U+03BC, both upper-case to U+039C), `<<<"ß"` not at `SS;`. The nowdoc pattern has no `i`:
  its label repeats exactly (`<<<'ſ'` doesn't close at `S;`).
- **Heredoc lines**: `(?:.*[\r\n])*?` — a line ends at CR or LF; a U+2028 or U+2029 ends `.*`
  without `[\r\n]` after it, so no heredoc passes one. The label (`[^']+`, `[^"]+`) may hold
  line breaks; it has to be followed by CR or LF.
- **Attributes** (`#\[(?:…)+\](?=\s*[a-z$#])`, `im`): the greedy loop takes every part it can
  (single characters including `]`, comments to the end of the line, block comments, strings)
  and gives them back until a `]` followed by spaces and a letter, `$` or `#`: the attribute
  ends at the **last** such `]` before the loop stops (an unclosed quote or comment, `#[`, or the
  end), not the first. `#[A] #[B] $x` is one attribute.
- **`keyword`'s lookbehind** (`(?:^|[^\s>:]|(?:^|[^-])>|(?:^|[^:]):)\s*`): a keyword is not one
  after `->` or `::` (and spaces), but is after `>` or `:` alone, and at the start (`>if` at
  the start of a fragment: `^` then `>`). The lookbehind starts at the last non-space before the
  keyword (or the one before it for `>` and `:`), which has to be in the fragment.
- **`package`** (`(namespace\s+|use\s+(?:function\s+)?)…\b(?!\\)`): no `\b` before the keyword
  (`reuse Foo` has the package `Foo`); after `use function` a name that ends in a backslash
  fails, and the regex then takes `function` itself as the name (`use function foo\1`).
- **Names**: `[a-z_]\w*(?!\\)\b` fails for a whole word followed by `\` (giving characters back
  leaves a word character next). Qualified names `(?:\\?\b[a-z_]\w*)+` are words joined by single
  backslashes; the first may take a leading `\`.
- **`attribute-class-name`** (`([^:]|^)…`): `[^:]` is tried before `^`, so `\A` at the start of
  the content gives `A` (after the `\`), not `\A`. `function`'s lookbehind is `(^|[^\\\w])`
  with `^` first.
- **`new self` / `new static`**: `class-name[0]`'s lookahead is `(?!\s+self|\s+static)` (no
  `\b`: `new selfish` has no class name), `class-name[5]`'s has `\b` (`new selfish` is one).
- **`type-hint`** can't match `false` or `null` (they need both `\s*\|` and `\s*\$` next).
- **`number`**: `0b`, `0o`, `0x` (any case) need their digit run to end at a `\b`, else the
  decimal alternative takes `0`; the decimal one has no `\b` at its end (`123abc` is `123`).
- **`function`**: `\\?[a-z_](?:[\w\\]*\w)?(?=\s*\()` — a name whose `[\w\\]` run ends in `\`
  (`a\(`) is no call: giving back leaves a run character before the `(`.
- **Interpolation**: `{$…}` needs at least one part and a `}` where the parts stop (no earlier
  boundary has `}` next); `$a` needs a character other than `\` and `{` before the `$` run (or
  the start of the string token's fragment). Inside: PHP, without hooks.
- **`delimiter`**: `<?php` needs a space after it (`<?php` alone is `<?` then `php`).

## Planted bugs

Each planted alone in a copy of `php.ts` (`cp`), `test/parity/php.test.ts` run (matchers,
tokens, placeholders), the file restored from the copy:

| Bug                                                                                     | Caught by                                                    |
| --------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| attribute: the first closing `]` instead of the last (the greedy loop's backtracking)   | `attribute[0]`, random, long random tokens                   |
| keyword: `>` or `:` as the first character of the fragment is no lookbehind (`^>` edge) | `keyword[8]`, random, long random tokens, real files         |
| interpolation: `\$a` interpolates (the `[^\\{]` lookbehind's escape rule)               | `interpolation[0]` (both strings), random tokens, real files |
| heredoc labels fold only ASCII (case folding of a backreference)                        | `string[1]` (top level and in attributes), random tokens     |
| heredoc lines end at U+2028 too (line terminator)                                       | `string[0]`, `string[1]` (both places), random tokens        |
| placeholders: a line comment runs past `?>`                                             | placeholder pattern (random, long random), random tokens     |
| greedy search: a remembered run claims no match at its end (memo)                       | random, long random tokens, real files                       |
| attribute memo: positions after the last closing `]` keep it                            | long random tokens (the suite's)                             |
| `<?php` without the space after it                                                      | `delimiter[0]`, random and long random tokens                |
| return type: no spaces skipped after the nullable `?` (`): ? int`)                      | `keyword[2]`, `class-name[12]`, `[13]`, random tokens        |

The return-type plant survived until the pieces had spaces between `?` and the type (`): ? int`,
`): ? Foo`, `):?\n\Foo\Bar`, `): ?\tarray`); the pieces only had `): ?string`.

Two planted changes survive and are equivalent (they change no result):

- `docTypeEnd` without the `\b` before a type word (`(?:\b[a-zA-Z]\w*|[|\\[\]])+`): a type word
  starts after the tag's `\s+` (`afterDocTag` returns the position after it), after one of
  `| \ [ ]`, or after a whole word that `wordEnd` consumed; none is a word character, so the
  `\b` always holds. The check stays, as the regex has it.
- `greedySearch` keeping the first stored run instead of the last search's: a run (no match from
  its start up to its end, a match at its end) is a fact about the text whatever `from` was, so
  a stale run only makes later searches longer, never different. The growth tests don't catch it
  either (`\A|` stays under 10x with it).

## Growth

`scripts/growth.ts php 8 400` (in `check-language.ts`): 0 of 896 inputs grow faster than 8x.
Found and fixed on the way:

- `A\B |xor` repeated (16k: ours 124 ms, 14.3x; Prism 127 ms, 12.6x): each qualified name after
  a `|` swallows the name before the next `|` (a rematch), which re-ran `class-name[1]` (a name
  after `|`), whose only match is at the very end: every search tested every `|`. Greedy
  patterns now remember their last search's run (`greedySearch`: the candidate it started at
  and the one it found), so a search starting inside it, or reaching it, stops there. After
  that, `|` repeated grew (a word-start scan to the end for each `|` in `keyword[4]`): the scan
  now stops at the next `|`.
- Qualified names before `|`, `$` and `::` (`class-name[4]`, `[7]`, `[9]`) are found from the
  needle backwards instead of testing every chain in the text.

Prism is superlinear and ours linear (`growth()` cases in `php.test.ts`; best of 3, a busy
machine):

| Input repeated | 4k: ours / Prism | 16k: ours / Prism |
| -------------- | ---------------- | ----------------- |
| `$$$`          | 1.2 / 19.9 ms    | 4.6 / 318 ms      |
| `'<?php '`     | 1.9 / 7.7 ms     | 6.8 / 124 ms      |
| `?>"<?`        | 2.5 / 6.2 ms     | 7.1 / 142 ms      |
| `\A\|`         | 4.5 / 18.1 ms    | 16.7 / 230 ms     |
| `new A\`       | 1.5 / 13.6 ms    | 4.9 / 197 ms      |
| `#[/*`         | 0.5 / 5.8 ms     | 2.4 / 87 ms       |
| `<<<A\n#`      | 3.0 / 2.7 ms     | 10.8 / 41 ms      |

### Known quadratic inputs: Prism's rematch cascades

Strings of different quotes that open inside each other: the single-quoted pattern finds
`'…'` strings, the double-quoted one (later in the grammar) swallows them, the rematch re-runs
the earlier string patterns from there, whose new matches the next double-quoted match swallows,
and so on to the end; every string starts a new cascade. The tokens differ after each cascade,
so the engine (Prism's algorithm step for step) runs them too; each step is a lookup in ours
(`nextOccurrence`, memoized string bodies). Prism is worse than quadratic here (~40x for 4x
the text). Measured (best of 3, a busy machine; tokens identical, checked at 1, 2, 5 and 300
repeats in `php.test.ts`):

| Input repeated | 4k: ours / Prism | 16k: ours / Prism |
| -------------- | ---------------- | ----------------- |
| `"'`           | 130 / 740 ms     | 1,944 / 32,826 ms |
| `` `" ``       | 109 / 534 ms     | 1,973 / 20,567 ms |
| `"'x`          | 54 / 331 ms      | 888 / 14,441 ms   |
| `/*"'`         | 32 / 186 ms      | 533 / 8,082 ms    |
| `#["'`         | 32 / 182 ms      | 511 / 8,053 ms    |
| `"$a'`         | 31 / 188 ms      | 497 / 8,027 ms    |
| `"#[a]'`       | 15 / 83 ms       | 230 / 3,585 ms    |
| `` `'" ``      | 203 / 525 ms     | 3,259 / 13,114 ms |
| `"{$'`         | 52 / 194 ms      | 808 / 5,970 ms    |
| `<?'"`         | 50 / 239 ms      | 809 / 11,616 ms   |
| `"{$a'`        | 33 / 120 ms      | 511 / 4,797 ms    |
| `"<<<A\n'`     | 20 / 8,684 ms    | 278 ms / not run  |
| `'<<<A\n"`     | 19 / 8,575 ms    | 275 ms / not run  |
| `<<<A\n"'`     | 20 ms / 9.3 s    | 272 ms / > 10 min |
| `"<?php '`     | 14 / 51 ms       | 213 / 1,553 ms    |

Variants behave alike (`'"`, `` `' ``, `'"x`, `"x'`, `"/*'`, `'$a"`). The growth search's random
pairs miss them (found by hand; the last eight rows by a reviewer). `` `'" `` is the slowest input
known: three quotes give two cascades per unit. Where the time goes (`--cpu-prof`, 16k): 70% in
`matchGrammar`'s node walk (`core/tokenize.ts`, Prism's algorithm), a few percent in PHP's
matchers, so it is the engine's cost; making it linear needs a single-pass stage that reproduces
the cascades' result (as for JSON's `/*/*"a`). A heredoc start (`<<<A` then a line break) before
a quote makes Prism much slower (9 s at 4k; its heredoc pattern scans every line to the end on
each rematch) but not ours (heredoc lines are memoized). Ours: in-process, best of 3 after a
warm-up; Prism: one run (the 16k heredoc rows were not run, the reviewer stopped `<<<A\n"'` after
10 minutes).

`A\B |xor` repeated is linear in the matchers now but still quadratic at large sizes (64k →
256k: 34 → 380 ms CPU, 11x): in each rematch a greedy pattern whose next match is at the end of
the text makes Prism's algorithm walk the token list to it (`matchGrammar`'s node walk, the
same in Prism). That is the engine's (and Prism's) cost, not a matcher's; it is not in the
`growth()` tests (ours is 6x faster than Prism at 16k: 22 vs 125 ms).

## Speed

`check-language.ts php` (187 corpus files, 1.0M characters, same process, alternating):
`{"coldMs":{"ours":203.4,"prism":118},"warmMs":{"ours":152.9,"prism":86.3},"warmRatio":1.77}`.
Most of the time goes to the word-scanning patterns (13 of them walk every word of a block) and
the greedy searches; the corpus runs through the placeholder path (markup, then each block).

## For a reviewer

- `greedySearch` (in `php.ts`): a greedy matcher's candidates (a character, a word start, a
  needle) and a test whose outcome doesn't depend on `from`; the last search's run is kept in a
  memo under the pattern's name (two entries, not one per candidate: recording every candidate
  made the corpus 15% slower). `wordBefore` and `chainThen` look backwards from a needle, so
  their match can start before `from`; they then redo that one needle with `from`.
- `canonicalize` follows the spec's Canonicalize for non-`u` regexes; V8 matched it on every
  piece tried (é/É, µ/μ, ß, ſ, ǅ is not in the pieces).
- The corpus (187 files, 1.0M characters) is phpactor, php-cs-fixer, PEAR (PHP's own library),
  nixpkgs' PHP files (Adminer, Matomo), flatted, and nvim-treesitter's and rainbow-delimiters'
  PHP test samples. Every file contains `<?`, so the
  real files run through the placeholder path; the plain-grammar path is covered by the random
  inputs (most have no `<?`).
