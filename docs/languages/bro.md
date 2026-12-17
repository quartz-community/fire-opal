# bro

`src/languages/bro.ts`: prism-bro.js (Bro, now Zeek) as Obsidian loads it. No other component
modifies it and it has no hook; the effective grammar (`scripts/dump-grammar.ts bro 3`) is
prismjs 1.30.0's file. It requires no other language; its only inside grammar is the comment's
`italic`. No shared file changed apart from `registry.ts` (generated).

Only `string` is greedy; every other pattern runs on the text between tokens.

## Prism quirks reproduced

- `comment` `(^|[^\\$])#.*`: a `#` after `\` or `$` is no comment (`$#x`, `\#`), and a `#` at
  the start of a fragment that isn't at `from` 0 is none either (`^` without `m` holds only at 0;
  the lookbehind character must lie at `from` or later). It runs before the greedy `string`, so a
  `#` inside a string first becomes a comment to the end of the line, which the string then
  swallows (rematch). `.` stops at CR, LF, U+2028 and U+2029. Inside: `\b(?:FIXME|TODO|XXX)\b`
  as `italic` (`TODOs` is not).
- `string` `(["'])(?:\\(?:\r\n|[\s\S])|(?!\1)[^\\\r\n])*\1` (greedy): a backslash takes CRLF as
  one escape, or any one character (a lone CR or LF, U+2028); an unescaped CR or LF, or a
  backslash at the end of the text, fails the string. U+2028/U+2029 are ordinary body
  characters. No choice can be given back, so the scan is deterministic and memoized per quote
  kind (`bro-string-double`, `bro-string-single`).
- `boolean` `\b[TF]\b`: only a lone `T`/`F`.
- `function` `(\b(?:event|function|hook)[ \t]+)\w+(?:::\w+)?`: only spaces and tabs between
  (`event\nf` is nothing); `events f` is nothing (no `\b` is needed after the keyword, but
  `[ \t]` is). `a::` without a word after `::` is just `a`.
- `builtin`: `@` directives (`@load-plugin`, `@load-sigs` before `@load`; `@load-x` is `@load`;
  `@ifdef`/`@ifndef`/`@endif`/`@if`; `@DIR`, `@FILENAME` case-sensitive) and attribute names with
  an optional `&`. The attribute names have **no `\b`**: `defaults`, `xlog`, `catalog`,
  `syslog` all contain a builtin (`log` in `catalog`). Prism's `&?` is greedy, so `&default`
  starts at the `&`.
- `constant` `(\bconst[ \t]+)\w+` with `i` (no `u`): `CONST x` and `Const\tx` too, ASCII folding
  only. `const é` is nothing (`é` isn't `\w`).
- `keyword`: case-sensitive; `in`/`int`/`interval` and `time`/`timeout` resolved by the trailing
  `\b` (`words`).
- `operator`: `&&` but no lone `&`; `!==`, `===`, `||`, `|`.
- `number` `\b0x[\da-f]+\b|(?:\b\d+(?:\.\d*)?|\B\.\d+)(?:e[+-]?\d+)?` (`i`): `0x1g` is `0` (the
  hex alternative fails its `\b`, giving back hex digits never reaches one), `0X1F` is hex, `1.`
  and `1.e3` are numbers, `1e` is `1`, `a1` is nothing. `\B\.` needs a non-word character (or
  the start) before the `.`: in `x.5` the number is `5` alone.

## Planted bugs

Each planted alone, the parity suite run (`npx vitest run test/parity/bro.test.ts`), restored from
a copy:

| Bug                                                                   | Caught by                                  |
| --------------------------------------------------------------------- | ------------------------------------------ |
| number: exponent kept without digits (`1e` → `1e`; backtracking)      | `number[0]`, random input                  |
| comment: lookbehind character allowed before `from` (lookbehind edge) | `comment[0]`                               |
| string: backslash + CRLF taken as two characters (escape rule)        | `string[0]`, random input                  |
| constant: no ASCII case folding (`CONST x`)                           | `constant[0]`, random input                |
| string: U+2028 ends the body (line-terminator rule)                   | `string[0]`, random input, other spaces    |
| number: hex alternative without its trailing `\b` (`0x1g`)            | `number[0]`, random input                  |
| function: `a::` taken as a name with an empty second part             | `function[0]`, random input                |
| string body scan not memoized                                         | the growth tests in `bro.test.ts` (3 of 6) |

The comment lookbehind bug is caught only by the matcher comparison: in tokenizing, a
non-greedy pattern always starts at a fragment's start (`from` 0 of a new string), so the
difference can't show in tokens.

## Growth

`scripts/growth.ts bro` (600 inputs): none above 8x. Probed by hand (units mixing openers:
`"#`, `#"`, `'"`, `"'#`, `'#"`, `"\`, `"a\`, `"` + LF, `"''`, `'""`, `"#"'`, `#'"`, `\#"`, `$#'`,
`"""'`, `"'#'`, `"\` + CRLF, `@"`, `&"#`, `event "`, `const '#`) at 4k, 16k and 64k: ours linear
on all. Prism is quadratic on unclosed strings on one line and on strings that swallow comments;
ours stays linear (best of three, ms):

| Unit repeated | ours 4k / 16k / 64k / 256k | Prism 4k / 16k / 64k |
| ------------- | -------------------------- | -------------------- |
| `"\`          | 1.8 / 6.7 / 18.9 / 83.6    | 19.4 / 231 / 3195    |
| `"a\`         | 1.8 / 3.8 / 14.6 / 85.8    | 8.0 / 137 / 2614     |
| `'a\`         | 1.0 / 4.0 / 14.9 / 71.6    | 8.4 / 139 / 2260     |
| `"#"'`        | 3.0 / 2.8 / 11.9 / 47.7    | 3.9 / 22.4 / 383     |
| `"'#'`        | 1.1 / 4.1 / 13.5 / 57.7    | 3.3 / 30.4 / 374     |

All are in `bro.test.ts` (`growth`), plus `\#"` (Prism linear: a comment-less `#` and a string at
every unit must not cost a pass each). Without the body memo the first three fail at 16x.

## Speed

`scripts/check-language.ts bro`: 142 real files, 451,517 characters; see the speed line below
(warm ratio about 1.8: Prism's regexes are few and simple here, and most of our time is the
engine's own `matchGrammar`, not the matchers).

Last run: warm ours 16.3 ms, Prism 9.6 ms (ratio 1.69); cold ours 71.7 ms, Prism 33.5 ms. An earlier run gave 1.85; a first-character table for `builtin` and the `afterWord` matchers made no measurable difference.

## For a reviewer

- The corpus is thin in kind: no Zeek/Bro scripts exist on this machine (`test/corpus/bro.txt`
  lists none) and RosettaCode has no Bro; it is the 136 GitHub files from
  `test/corpus/github.json` plus Prism's 6 fixtures.
- `builtin` has no word boundaries in Prism, so attribute names light up inside identifiers;
  that is Prism's behaviour, reproduced.
