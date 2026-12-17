# squirrel

`src/languages/squirrel.ts`: prism-squirrel.js as Obsidian loads it. It extends clike; no other
component modifies it, and it has no hook. The effective grammar (`scripts/dump-grammar.ts
squirrel 3`) is prismjs 1.30.0's file: clike's block comment, Squirrel's line comment, `char`
(inserted before `string`), `string`, `class-name` (inside: `punctuation` `\.`), `keyword`,
clike's `boolean` and `function`, `number`, `attribute-punctuation` (alias `important`),
`lambda` (alias `operator`), `operator`, `punctuation`. Greedy: both comments, `char`, `string`.
No inside grammar is another language. Prism knows it only as `squirrel`.

Reused from `clike.ts`: the `boolean` and `function` matchers (the same regexes). The block
comment has the same regex as clike's, but its matcher is our own: it finds `/*` by lookup
(`nextOccurrence`), since the pattern is greedy. No shared file changed apart from `registry.ts`
(generated).

## Prism quirks reproduced

- `comment[1]` `(^|[^\\:])(?:\/\/|#).*` (greedy): `#` comments too, after any character but `\`
  and `:` (so `://` is no comment, `:///` is one from the second `/`; `a#b` has one). `.*` stops at
  every line terminator (`\r`, U+2028, U+2029). `^` without `m`: only the start of the text.
- `char` `(^|[^\\"'])'(?:[^\\']|\\(?:[xuU][0-9a-fA-F]{0,8}|[\s\S]))'` (greedy): exactly one
  character or escape between the apostrophes, a line break included (`'\n'` with a real line
  break is a char). After `\x`, `\u`, `\U` (case-sensitive: `\X` is the one-character escape)
  the hex digits are taken greedily, up to eight, and the close must follow the whole run: giving
  digits back leaves a hex digit where the `'` is needed. So `'\x41'` and `'\U0001F604'` are
  chars, `'\x012345678'` (nine digits) is none. No char after `\`, `"` or `'` (`''a'` has none at
  either apostrophe of `''`).
- `string` (greedy, lookbehind `[^\\"'@]`):
  - Verbatim `@"(?:[^"]|"")*"(?!")`: line breaks are fine; `""` is a quote inside; the string ends
    at the first `"` not followed by another (an odd run of quotes closes at its last one). With
    no such quote before the end of the text, there is no verbatim string at all (giving back a
    pair leaves `"` + `"`, which the lookahead rejects): `@"a""` is none, its `""` is a string.
  - Regular `"(?:[^\\\r\n"]|\\.)*"`: `\r` and `\n` end it unclosed, U+2028 and U+2029 are
    ordinary characters inside it, but a `\` before U+2028 fails the string (`.`).
  - A `"` after `@` can only start a verbatim string (`@` fails the regular string's lookbehind),
    and an `@"` after `\`, `"`, `'` or `@` is none: `@@"a"` and `\@"a"` have no string.
- `class-name` `(\b(?:class|enum|extends|instanceof)\s+)\w+(?:\.\w+)*`: dotted names, the dot
  only when a word follows (`class A.` is `A`); not greedy, so its `\b` and the name stop at the
  fragment's edges.
- `number` `\b(?:0x[0-9a-fA-F]+|\d+(?:\.(?:\d+|[eE][+-]?\d+))?)\b`: no `i` flag (`0X1F` is no
  number). The exponent only directly after the `.` (`1.e5`, `1.E-5`); `1e5` and `12a` are none;
  a fraction or exponent not followed by a word end falls back to the integer before the `.`:
  `1.5e3`, `1.5x`, `1.e5x` are `1`.
- `operator`: the alternatives in order, so `<<=` is `<<` + `=`, `>>=` is `>>` + `=`, `&=` is
  `&` + `=`, `^=` is `^` + `=`, `<=>` and `<-` are one each; `?` is no operator. `</` and `/>`
  are `attribute-punctuation` (alias `important`), before `operator`; `@` before `(` is `lambda`.
- `punctuation` has no `:` (that is an operator: `:` and `::`).

## Planted bugs

Each bug was planted alone in a copy of `squirrel.ts` (`cp` before, restored from the copy,
compared with `cmp`), and `test/parity/squirrel.test.ts` run:

| Bug                                                                     | Caught by                                                 |
| ----------------------------------------------------------------------- | --------------------------------------------------------- |
| number: no fall-back to the integer when the fraction fails (backtrack) | `number[0]`, random tokens (all three kinds), real files  |
| verbatim string: a `""` at the end of the text closes it (lookahead)    | `string[0]`, random tokens (all three kinds)              |
| char: nine hex digits after `\x` (backtracking, `{0,8}`)                | `char[0]`, random tokens (all three kinds)                |
| string lookbehind accepts `'` (lookbehind edge)                         | `string[0]`, random tokens (all three kinds)              |
| verbatim string: lookbehind character before `from` accepted            | `string[0]`, random tokens (all three kinds)              |
| line comment: `:` accepted before `//`/`#` (lookbehind)                 | `comment[1]`, random tokens (all three kinds), real files |
| block comment: `\` accepted before `/*` (lookbehind)                    | `comment[0]`, random tokens (all three kinds)             |
| class-name: `\b` before the keyword not checked at `from`               | `class-name[0]` (matchers only)                           |
| string escape `\.` takes line terminators (escape rule)                 | `string[0]`, random tokens (all three kinds)              |
| regular string ends at U+2028 too (line-terminator rule)                | `string[0]`, random tokens (all three kinds)              |
| number: `0X` accepted (case)                                            | `number[0]`, random tokens (all three kinds)              |
| char: `\X` + hex digits accepted (case, `[xuU]`)                        | `char[0]`, random tokens (all three kinds)                |
| number: exponent without a `-` sign                                     | `number[0]`, random tokens (all three kinds), real files  |
| operator: `<<=` as one token                                            | `operator[0]`, random tokens (all three kinds)            |
| lambda: `@ (` (a space before the `(`) accepted (lookahead)             | `lambda[0]`, random tokens                                |
| no memo for the verbatim string's body                                  | not caught: equivalent (see below)                        |
| one memo for both string kinds                                          | not caught: equivalent (see below)                        |

The class-name plant is caught only by the matcher comparison: the pattern isn't greedy, so the
engine calls it at a fragment's start, where the character before `from` is never a word
character of the same fragment.

The two memo plants are equivalent. A verbatim body that fails runs to the end of the text, but
then holds only even runs of quotes, so no later opener inside it scans far (an `@"` there is
closed by its second quote, a `"` that can start a regular string is the first of a pair: `""`),
and a greedy search that passes the failing opener continues after it: each opener's body is
scanned once, with or without the memo. For the same reason the two scans never pass the same
positions, so one shared memo gives the same answers.

## Growth

The growth search (`check-language`) flags one input, which Prism has too (its report: ours 15.4x,
160 ms; Prism 15.6x, 115 ms for 4x the text; the second unit below is the same cascade):

| Unit          | Prism 4k / 16k / 64k  | Ours 4k / 16k / 64k   |
| ------------- | --------------------- | --------------------- |
| `*/"a\nb"://` | 11.5 / 174.8 / 2389.7 | 11.1 / 150.5 / 2982.8 |
| `*/"a"://`    | 13.2 / 284.9 / 4528.0 | 12.6 / 253.8 / 5181.0 |
| `*/"a"\//`    | 13.4 / 162.7 / 2749.2 | 13.5 / 189.5 / 3418.6 |
| `*/@"a\n"://` | 7.3 / 146.9 / 1917.2  | 9.9 / 124.6 / 2286.7  |
| `*/@"a"://`   | 9.2 / 167.0 / 3210.8  | 12.0 / 192.7 / 4116.4 |

(ms, best of three, Prism and ours from source via tsx.) The cause is Prism's rematch cascade:
`//*/` starts a block comment at its second `/` (the `//` after `:` is no line comment), which
ends at the next unit's `*/`; the string `"://*/"` that starts before the comment ends inside it
and swallows it, and the rematch finds the next block comment from the rest, which reaches past
the next string, and so on to the end of the text. Each string starts such a cascade: Prism calls
the block comment's regex 40,200 times on 4k characters, ours its matcher 40,001 times. Like
SQL's `` `a``b`>=''' `` and JSON's `/_/_"a`, fixing it needs a pass that reproduces the cascade's
result; ours is within 1.3x of Prism on it. The variants in the table's last three rows (found in
review; at 64k one run each) are the same cascade: `\` stops the line comment as `:` does (`\//*/`), and a verbatim string `@"…"`
(with or without a line break) swallows the block comment as a regular string does. They are
not in `test/parity/squirrel.test.ts` (`growth` checks linear growth, which neither Prism nor
ours has on them).

`check-language`'s growth search also flagged `'"a"E` as REVIEW once: it is noise (a few
milliseconds at 16k). Measured again, it is linear: Prism / ours 2.2 / 3.6, 1.4 / 1.8, 5.3 / 8.5,
22.3 / 51.1 ms at 4k / 16k / 64k / 256k characters.

Probed by hand (units mixing openers: `"`, `@"`, `'`, `/*`, `//`, `#`, unclosed ones, `\`, line
breaks), at 4k / 16k / 64k characters, and ours-only up to 1M characters: everything else is
linear for us. Where Prism is quadratic the unit is in `test/parity/squirrel.test.ts`
(`growth`):

| Unit                   | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| ---------------------- | -------------------- | ------------------- |
| `"//"; `               | 5.0 / 44.2 / 693.8   | 2.5 / 2.3 / 17.4    |
| `"#"; `                | 4.1 / 38.8 / 643.8   | 1.1 / 2.9 / 25.6    |
| `@"#"; `               | 3.1 / 37.2 / 565.8   | 1.1 / 4.0 / 12.7    |
| `'#'; `                | 3.0 / 36.7 / 542.2   | 1.0 / 8.7 / 14.2    |
| `"/*"*/`               | 3.3 / 42.4 / 619.3   | 2.8 / 2.5 / 20.3    |
| `/*#*/"`               | 2.1 / 17.2 / 209.3   | 0.9 / 1.6 / 11.4    |
| `//@"` + `\n` + `"`    | 2.0 / 28.4 / 473.5   | 1.2 / 2.0 / 11.9    |
| `#"` + `\n` + `@"`     | 2.8 / 31.4 / 465.2   | 1.1 / 4.4 / 21.1    |
| `@"#` (unclosed chain) | 2.9 / 45.5 / 601.5   | 0.6 / 3.4 / 24.7    |
| `"//` (unclosed)       | 3.6 / 63.3 / 911.9   | 0.8 / 2.2 / 21.1    |

These are rematch cascades of a string (or char) swallowing the comment that starts inside it.
A greedy matcher finds its characters by lookup (`nextOccurrence`: `/*`, `#`, `//`, `'`, `"`), so
a character that doesn't occur costs no scan per search.

## Speed

`check-language`: 145 real files (1,940,412 characters), warm: ours 112.8 ms, Prism 92.8 ms
(ratio 1.22); cold 208.5 ms against 137.1 ms (an earlier run: 86.6 / 73.1 ms warm, ratio 1.19).
Within the 2x the recipe allows, but slower than Prism: the corpus is mostly game scripts
(Titanfall, Portal 2), long files of plain code where Prism's few regexes are cheap.

## Corpus

RosettaCode: 3 solutions. GitHub: 131 files (`test/corpus/github.json`, 15 repositories: Titanfall
2 / Apex mods (Northstar, r5_flowstate, scripts_r5), Portal 2 and CS:GO VScripts, Battle Brothers,
War Thunder data, Electric Imp reference, SuperTux Advance, …). Prism's fixtures: 11. No local
Squirrel files on this machine (searched /nix/store, /usr/share, ~ for `.nut`, `.squirrel`).
