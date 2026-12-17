# smarty

`src/languages/smarty.ts`: prism-smarty.js as Obsidian loads it. No other component changes it;
the effective grammar (`scripts/dump-grammar.ts smarty 3`) is prismjs 1.30.0's file. Prism knows
it only as `smarty`. Its inside grammars are its own (`string[0] > interpolation`) and two
languages: `embedded-php > smarty` and `string[0] > interpolation > expression` are Smarty
itself, `embedded-php > php` is PHP's grammar (`src/languages/php.ts`, tested in its own suite).

## How it tokenizes

prism-smarty.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every
Smarty tag becomes a placeholder (`___SMARTY0___`), the code is tokenized as **markup**, and each
tag is put back as a `smarty` token (alias `language-smarty`) holding the tag tokenized with this
grammar. So the grammar only ever runs on a tag (and, inside, on an interpolation or a `{php}`
delimiter). `definition.tokenize` is `tokenizeTemplating` with the tag finder and the filter
below; `buildPlaceholders` already took a filter (no shared file changed).

### The tag pattern (`smartyTags`)

prism-smarty.js builds it with `RegExp`: `\{\*[\s\S]*?\*\}` | `\{php\}[\s\S]*?\{\/php\}` | a
block `\{(?:[^{}"']|<str>|\{(?:[^{}"']|<str>|\{(?:[^{}"']|<str>)*\})*\})*\}` with `<str>` =
`"(?:\\.|[^"\\\r\n])*"|'(?:\\.|[^'\\\r\n])*'`, flag `g`.

- At each `{` the comment is tried first (to the first `*}` from two characters on: `{*}` is no
  comment, `{**}` is), then `{php}` (to the first `{/php}`), then the block. An unclosed `{*` or
  `{php}` falls through to the block, which parses `*` or `php}`… as block characters.
- The block is deterministic: each item starts with a different character (`"`, `'`, `{`, or
  anything else but `}`), a string or nested group is fixed by its start, and giving an item back
  leaves a character that isn't `}` next. So the first way through is the only one; a block fails
  at a fourth level of `{`, a string that doesn't close (a CR or LF, a backslash before a line
  terminator, the end) or the end of the code. A `{` or `}` inside a quoted string doesn't count.
- The next `*}` and `{/php}` are kept between calls (the starts only grow), and the string and
  group scans are remembered per position (see Growth).
- `test/parity/smarty.test.ts` also compares `smartyTags` with Prism's `smartyPattern` itself,
  match after match, on 20,000 random texts.

### The `{literal}` filter

The hook passes a filter: a match equal to `{/literal}` ends literal mode; in literal mode a match
is left as text; a match equal to `{literal}` starts it (and is itself a tag). The regex still
consumes every match in literal mode: `{literal}{* {/literal} *}{$a}` stays literal through
`{$a}` (the comment swallowed the `{/literal}`). Only the exact texts count (`{ literal}` is an
ordinary tag). The state is new for each text (`literalFilter()` per tokenize; planted bug 5).

## Prism quirks reproduced

- `comment`, `embedded-php`, `keyword` and `delimiter` start with `^` and are greedy (no `m`
  flag): they only match at the start of the whole text (the tag), `delimiter`'s `\}$` only at its
  end. Inside `embedded-php`, `smarty` (`^\{php\}|\{\/php\}$`) isn't greedy: it matches `{php}` at
  the start of each fragment, so `{php}{php}x{/php}` gives two `smarty` tokens before the PHP.
- `keyword` (`(^\{\/?)[a-z_]\w*\b(?!\()`, `i`): the whole name after `{` or `{/` unless a `(`
  follows (a shorter name has a word character next: no `\b`). `i` without `u` folds ASCII only:
  `{K}` (Kelvin sign) and `{ſ}` are no keywords (planted bug 4).
- `string[0]`'s `interpolation` (`\{[^{}]*\}|`[^`]*``): a `{`whose next brace is another`{`
fails and the search moves on (`"{a{b}"`→`{b}`), so does an unclosed backtick; the
interpolation's punctuation is `^[{`]|[`}]$`on each fragment (the first, then the last
character), the rest is Smarty again.`variable`in strings is`\$\w+` (`"$1"`is a variable;
outside strings`\$(?!\d)\w+` isn't).
- Strings: a backslash takes any character but a line terminator (`.`), so `'\` + U+2028 fails,
  while a bare U+2028 is a body character (`[^'\\\r\n]`). Same in the tag pattern (planted bug 3).
- `number`: no `\b` after the hex digits (unlike Handlebars): `0x1g` is the number `0x1`. `0X1`
  is `0`; `1.`, `1.e5`, `.5` (no word character before the dot) as in the other C-like numbers.
- `variable[2]` (`(\.|->|\w\s*=)(?!\d)\w+\b(?!\()`, lookbehind): the leftmost lookbehind start
  decides; for `\w\s*=` that is the last word character before the `=`. The name is the whole
  run, not followed by `(` and not starting with a digit. `variable[3]` is `[name]` (a name, the
  whole run, `]` right after).
- `function` (`(\|\s*)@?[a-z_]\w*|\b[a-z_]\w*(?=\()`, `i`, lookbehind): after `|` and its
  spaces, an optional `@` and a name (the `@` is in the token: `|@count`); else a name at a word
  start right before `(`. The second alternative has no group 1: nothing is cut off.
- `attr-name` (`\b[a-z_]\w*(?=\s*=)`, `i`): the whole name, `=` after its spaces; `==` counts
  (`a == b` makes `a` an attribute name).
- `operator[1]` (`\bis\s+(?:not\s+)?(?:div|even|odd)(?:\s+by)?\b`, case-sensitive): `is` at a
  word start; `is div bye` falls back to `is div` (the `\b` after `by` fails, `(?:\s+by)?` is
  dropped; planted bug 1); `is notodd`, `is oddly` and `is evenby` are no operators.
- `operator[2]`'s `gt?e|gt|lt?e|lt|neq?`: `gte`, `ge`, `gt`, `lte`, `le`, `lt`, `neq`, `ne`, as
  whole words. `boolean` is case-sensitive (`True` is no boolean).

## Planted bugs

Each bug was planted alone in a copy of `smarty.ts`, `test/parity/smarty.test.ts` run, and the
file restored from the copy (`cp`):

| Bug                                                                                      | Caught by                                                  |
| ---------------------------------------------------------------------------------------- | ---------------------------------------------------------- |
| `is div by` + word character: no fallback to `is div` (backtracking)                     | `operator[1]`, random tokens (all three suites)            |
| `variable[2]`'s lookbehind may start one character before `from` (lookbehind edge)       | `variable[2]`                                              |
| tag pattern: a backslash escapes U+2028 in a tag's string (escape rule, line terminator) | the tag pattern test, random tokens (all suites)           |
| `[a-z_]` with `i` also takes U+212A and U+017F (case folding)                            | `keyword[0]`, `function[0]`, random tokens                 |
| `{literal}` state kept from one text to the next (the filter made once)                  | random tokens, real files                                  |
| one memo table for all three group levels (wrong memo)                                   | long random tokens (both suites of long texts), real files |
| one memo for both quote kinds of the grammar's strings                                   | not caught: equivalent (see below)                         |

All were caught on the first run except the last, which is equivalent: a string scan records
and looks up only positions right after its own quote character, so the double- and
single-quoted scans' positions never overlap and one map serves both.

## Growth

`scripts/growth.ts smarty` (pieces and their pairs and triples at ~4k and ~16k characters) found
one input, `"{""a\"b"` repeated: ours 14.7x, Prism 15.5x (16k: ours 40 ms, Prism 26 ms). Each
`{` inside a string starts a block of its own, whose strings are out of step with the previous
block's (one is inside a string where the other isn't) until both reach the end of the same item;
every block fails at the end of the code, so each scanned to the end. Fixed: the string and
group scans of the tag pattern remember their result where another scan can rejoin them (after a
quote or a brace; a group's result per level). Now linear (see the table).

By hand (repeat units at 4k and 16k characters, `scratchpad` probe; ms, best of three, machine
under load):

| Unit        | Ours 4k | Ours 16k | Prism 4k | Prism 16k |
| ----------- | ------- | -------- | -------- | --------- |
| `"{""a\"b"` | 0.4     | 0.3      | 1.9      | 28.4      |
| `'{''a\'b'` | 0.1     | 0.3      | 2.9      | 28.9      |
| `{*`        | 1.0     | 1.0      | 1.6      | 23.5      |
| `{php}`     | 3.2     | 9.0      | 5.4      | 112.1     |
| `{* {php}`  | 1.5     | 5.7      | 3.6      | 81.3      |
| `{php}{*`   | 1.7     | 4.0      | 4.2      | 112.5     |
| `{\"`       | 0.8     | 0.4      | 5.0      | 78.1      |
| `{"\"}`     | 0.2     | 0.5      | 3.9      | 67.7      |
| `{{"}`      | 2.0     | 6.3      | 2.9      | 71.4      |

Prism's are its regex searching from every `{` to the end (`[\s\S]*?` for `{*` and `{php}`, a
failing block). These units are in `test/parity/smarty.test.ts`'s `growth` block. Inside one long
tag (`{` + unit × n + `}` with `"\"`, `'\'`, `"{"`, `"a" `, `$a.b `, `is not `, `a=`, `| `,
`[a`, `#a`, `` "` ``, `"{$a}{" `, ``"`{"``) both grow linearly.

## Speed

The memo is a table per kind, not a map, and records only the positions where a later scan can
rejoin: recording every position of a 55k-character string (a base64 `data:` URI in a CSS rule,
which the tag pattern takes as a block) cost 10 ms a file, 15x Prism. check-language:

```
{"language":"smarty","files":112,"chars":1215596,"coldMs":{"ours":121.7,"prism":86.2},"warmMs":{"ours":56.3,"prism":62.3},"warmRatio":0.9}
```

Before (95 files, the GitHub ones and the fixtures): 2.61x warm with the grammar's string memo recording every position in a map (`memoized`), 4.35x with the tag pattern memoized the same way.

## For a reviewer

- Real Smarty is thin: no RosettaCode language, and the 83 GitHub files listed for `smarty` in
  `test/corpus/github.json` are almost all Go/Helm, Jinja and other `.tpl` templates (`{{ … }}`),
  not Smarty. Prism's 12 fixtures are the only real Smarty. `test/corpus/smarty.txt` lists other
  local templates and HTML pages with inline CSS and JavaScript (no Smarty exists on this
  machine). The pieces and the tag pattern test carry the Smarty-specific coverage.
- The tag pattern's memo correctness rests on the argument in `groupEnd`'s comment (two scans at
  the same level rejoin only at the end of a string or group); the planted wrong-memo bug and the
  long random suites check it.
