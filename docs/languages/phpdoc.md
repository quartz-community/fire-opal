# phpdoc

`src/languages/phpdoc.ts`: `Prism.languages.phpdoc` (prism-phpdoc.js over prism-javadoclike.js)
as a fence language of its own. The module only registers the grammar object PHP already had
for its doc comments (`phpdoc` in `src/languages/php.ts`, PHP's `doc-comment` inside is
`{ rest: phpdoc }`, exactly as in Prism, where `javadoclike.addSupport('php', phpdoc)` puts the
same object there). No matcher was written or changed: the grammar's matchers were already at
parity under PHP's suite, and now run under phpdoc's own suite and pieces (PHP's suite stops at
the registered language, as it does for other embedded languages). Shared files changed: none
apart from `registry.ts` (generated).

Effective grammar (`scripts/dump-grammar.ts phpdoc 3`), no flags but `m` on `keyword`, nothing
greedy, no aliases, no hook (prism-php.js's before/after-tokenize hooks check
`env.language === 'php'`, so a `phpdoc` fence gets none):

| Type                       | Pattern                                                                                                        | Matcher (file)                         |
| -------------------------- | -------------------------------------------------------------------------------------------------------------- | -------------------------------------- |
| `parameter`                | `(@(?:global\|param\|property(?:-read\|-write)?\|var)\s+(?:TYPE\s+)?)\$\w+` lookbehind                         | `docParameter` (php.ts)                |
| `class-name`               | `(@(?:global\|package\|param\|property(?:-read\|-write)?\|return\|subpackage\|throws\|var)\s+)TYPE` lookbehind | `docClassName` (php.ts)                |
| `class-name > keyword`     | `\b(?:array\|bool\|…\|void)\b`                                                                                 | `words` (php.ts)                       |
| `class-name > punctuation` | `[\|\\[\]()]`                                                                                                  | `oneOf` (php.ts)                       |
| `keyword`                  | `(^[\t ]*(?:\/{3}\|\*\|\/\*\*)\s*\|\{)@[a-z][a-zA-Z-]+\b` (`m`)                                                | `tagKeyword` (jsdoc.ts, javadoclike's) |
| `punctuation`              | `[{}]`                                                                                                         | `oneOf`                                |

`TYPE` is `(?:\b[a-zA-Z]\w*|[|\\[\]])+`.

## Prism quirks reproduced

- Tags are case-sensitive: `@Param int $a` has no `parameter` or `class-name`, and no `keyword`
  either (`[a-z]` first).
- `@property-read` / `@property-write` need the spaces right after the suffix; `@property-reads x`
  and `@property-x` are nothing (backing off to `@property` leaves `-` where `\s+` is needed).
- `parameter` takes the type and its spaces into the lookbehind only when a `$name` follows them;
  otherwise only a `$name` right after the tag's spaces. `@param int $` and `@param int\n$a` (the
  `\s` includes line breaks and U+00A0) are handled as the regex does.
- `class-name` follows `parameter`, so in `@param int $a` the type is cut off from the tag by
  nothing: `int` is a class-name (with a `keyword` inside), `$a` a parameter. The inner
  `punctuation` class has `(` and `)`, which a type never contains (dead branch in Prism too).
- `keyword` (`@tag` at a line start after a required `///`, `*` or `/**` and any `\s`, or right
  after `{`): the name has at least two characters and backs off over a trailing `-` to reach a
  `\b` (`* @ab- x` has the keyword `@ab`). `^` is multiline (after `\n`, `\r`, U+2028, U+2029)
  and, the pattern not being greedy, also at every fragment's start: in `@param $a * @bc`, `@bc`
  is a keyword (the fragment after the parameter, ` * @bc`, starts at a `^`), while `x * @bc` has
  none. `[\t ]*` before the marker takes no other space (U+00A0 before `*` is no line start).

## Planted bugs

Each planted alone (copies of `php.ts` and `jsdoc.ts` saved with `cp`, restored from them), then
`test/parity/phpdoc.test.ts` run:

| Bug                                                                       | Caught by                                                       |
| ------------------------------------------------------------------------- | --------------------------------------------------------------- |
| tag name: no backing off to a `\b` (backtracking)                         | `keyword[0]`, random input (all three kinds)                    |
| `^` accepted after any `\s`, not only line terminators (line terminators) | `keyword[0]`, random input (all three kinds)                    |
| `\` not part of a type expression (namespace separator)                   | `parameter[0]`, `class-name[0]`, random input, real files       |
| tags matched case-insensitively (case folding)                            | `parameter[0]`, `class-name[0]`, random input (all three kinds) |
| `[\t ]*` before the marker takes any `\s` (whitespace rule)               | `keyword[0]`, random input (all three kinds), real files        |

The case-folding bug survived the first pieces (none had an upper-case tag); pieces `@Param `,
`@VAR `, `@pAram `, `@property-READ `, … were added and it is caught.

## Growth

`scripts/growth.ts phpdoc`: 0 of 580 inputs grow faster than 8x. Nothing is greedy, so there
are no rematch cascades; every matcher is called once per fragment and scans forward from `@`
to `@`. Probed by hand (ours vs Prism, ms, 4k / 16k / 64k characters):

| Unit repeated            | Ours            | Prism           |
| ------------------------ | --------------- | --------------- |
| `@param a`               | 1.8 / 3.3 / 9.3 | 1.5 / 3.6 / 5.3 |
| `@param a\b\|c[] `       | 0.8 / 2.1 / 7.6 | 0.2 / 1.2 / 4.3 |
| `@param `                | 0.4 / 1.7 / 3.6 | 0.0 / 0.1 / 0.4 |
| `{@a`                    | 0.5 / 1.8 / 5.5 | 0.2 / 0.6 / 2.6 |
| `@var x\n`               | 0.7 / 2.3 / 9.5 | 0.2 / 1.5 / 6.8 |
| `@param a $b * @x {@y} ` | 0.8 / 1.0 / 5.9 | 0.3 / 1.2 / 4.0 |

All linear; no `growth()` cases (nothing was fixed). `@param ` repeated (every tag followed by
another tag) is where we are furthest behind Prism (a few ms at 64k), still linear.

## Speed

`check-language`: 217 files, 1.68M characters, warm ours 10.8 ms vs Prism 11.5 ms (ratio 0.94; cold 23.5 vs 24.8 ms).

## Corpus

No RosettaCode language and no GitHub files listed for phpdoc; Prism's 4 phpdoc fixtures. The
local list (`test/corpus/phpdoc.txt`, 213 files) is PHP source from phpactor's vendor tree in
`/nix/store` (amphp, symfony, twig, phpstorm-stubs, psr, monolog, …), chosen by how many doc
tags they have and not already in `test/corpus/php.txt`. Whole PHP files are tokenized as
phpdoc (parity holds on any text); their doc comments are the real PHPDoc in them.
