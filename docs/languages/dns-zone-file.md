# DNS zone file

`src/languages/dns-zone-file.ts`, from `prism-dns-zone-file.js` (no other component changes it,
no hook; `dns-zone` is an alias). Token types in Obsidian's order: `comment`, `string` (greedy),
`variable` (two patterns), `keyword`, `class` (alias `keyword`), `type` (alias `keyword`),
`punctuation`. No inside grammars. `string` is the only greedy pattern, so the only rematches
are strings swallowing comments (and nothing else: no other pattern runs before `string`).

## Prism quirks reproduced

- **`comment` (`;.*`) comes first and needs no line start**: a `;` anywhere outside an earlier
  token starts one, to the next line terminator (`\n`, `\r`, U+2028, U+2029). A `;` inside a
  string is first taken as a comment, then the greedy string swallows the comment and the
  comment is matched again after the string (`"v=DMARC1; p=none;"` is one string).
- **Strings: `"(?:\\.|[^"\\\r\n])*"`**. The class excludes only `\r` and `\n`, so a string goes on
  across U+2028 and U+2029, but the escape's `.` doesn't take them: `"a\` + U+2028 + `"` is no
  string, `"a` + U+2028 + `b"` is one. A backslash before `\n`, `\r` or at the end ends the
  attempt. The loop's two alternatives start with different characters, so a string closes at
  the first quote the loop reaches. After a failed attempt the next quote is tried, an escaped
  one inside the failed attempt included: in `\"x"` the quote after the backslash opens the
  string `"x"`, and in `"a\"b"` + line break the escaped quote's attempt is tried (and cut by the
  line break as well).
- **`$` without `m`**: `variable[1]` (`(^|\s)@(?=\s|$)`), `class` and `type` have no `m` flag,
  so their `^` is the start of the fragment (after a string or comment token, `@`, `IN` or `A`
  at a fragment's start count as preceded by `^`: `"x"IN ` has the class `IN`), and `$` is the
  fragment's end. Line terminators are `\s` anyway.
- **`m` on `keyword` and `variable[0]`**: `$TTL`, `$ORIGIN`, `$INCLUDE` and the name after
  `$ORIGIN` need a line start, which holds after U+2028 and U+2029 too, and at a fragment's
  start. Case matters (no `i`): `$ttl`, `in`, `mx` are plain text.
- **`$ORIGIN[ \t]+\S+`**: only spaces and tabs between `$ORIGIN` and the name; `$ORIGIN` +
  U+00A0 or `\v` + name has no variable (but still the `keyword`, since `(?=\s|$)` takes any
  `\s`). The variable's lookbehind covers `$ORIGIN`, which `keyword` then takes.
- **Types and classes: the whole run of `\S`**. The lookahead `(?=\s|$)` after the alternation
  means the alternative that matches is the one equal to the whole non-space run (`A` is tried
  first on `AAAA`, then fails the lookahead): `AA`, `NSAP-`, `NSEC4`, `A;` are nothing, `NSAP-PTR`
  and `NSEC3PARAM` are types. A type glued to `(` or `;` is no type (`TXT(`).
- **`@` stands alone**: `(^|\s)@(?=\s|$)`; `@a`, `a@`, `(@)` and `"@"` have no variable.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                     | Caught by                                                   |
| ----------------------------------------------------------------------- | ----------------------------------------------------------- |
| string escape `\\.` takes a line terminator (escape rule)               | `string[0]`, random input (all kinds)                       |
| `class`/`type` lookbehind `\s` may sit before `from` (lookbehind edge)  | `class[0]`, `type[0]` (pattern level)                       |
| `keyword`'s `^` (m) holds only after `\n` (line-terminator rule)        | `keyword[0]`, random input (all kinds)                      |
| a quote whose string fails ends the search (no retry at the next quote) | `string[0]`, random input (all kinds), real files           |
| `class`/`type` fold case (`mx`, `in`)                                   | `class[0]`, `type[0]`, random input (all kinds), real files |
| U+2028 ends a string (`[^"\\\r\n]` read as `.`)                         | `string[0]`, random input (all kinds)                       |

The lookbehind bug is caught only at the pattern level: the engine calls a pattern that isn't
greedy on a fragment from its start, where the character before `from` is outside the fragment.

## Growth

`check-language`'s growth search: 0 of 619 inputs grow faster than 8x.

By hand (rematch cascades, best of three, ms; Prism with Obsidian's components):

| Unit repeated | 4k: Prism / ours | 16k: Prism / ours | 64k: Prism / ours |
| ------------- | ---------------- | ----------------- | ----------------- |
| `";"`         | 5.4 / 6.1        | 29.4 / 2.4        | 517.6 / 12.1      |
| `" ;"`        | 3.2 / 2.9        | 24.1 / 2.4        | 269.8 / 7.0       |
| `"a\"; `      | 0.9 / 0.6        | 14.6 / 2.4        | 209.7 / 14.4      |
| `"\";`        | 3.3 / 2.8        | 21.7 / 2.9        | 319.1 / 18.8      |
| `\"`          | 5.9 / 3.0        | 106.3 / 16.5      | 1868.6 / 57.5     |
| `"\"\`        | 11.7 / 4.6       | 113.0 / 15.1      | 1467.4 / 52.4     |

Prism is quadratic on all of them: the first four are its rematch cascade (each string
swallows the comment that starts inside it, and the comment is matched again on the rest of
the line); in the last two every quote's string attempt scans to the end of the line. Ours is
linear (the string scan is memoized: where it ends from a position doesn't depend on the quote
it started from; 1M characters of `\"`: 0.94 s, of `"\"\`: 0.92 s, about 4x the 256k time).
All six are in `test/parity/dns-zone-file.test.ts` (`growth`). Other mixes probed (`";` + line
break, `"(;`, `"\r";`, `$ORIGIN "`, ` @ "`, ` IN ";`, `()`, ` A`) are linear in both.

## Speed

`check-language`: 158 files, 2.7M characters, warm 41.7 ms ours against 27.8 ms Prism (1.5x),
cold 109.7 against 48.6 ms (an earlier run: 1.78x). The time goes to `class` and `type`, which, like Prism's regexes,
look at every character (a `\s` before a word can be any whitespace, so there's no character
to jump to); they skip printable ASCII in a tight loop and look words up by first character and
length. `punctuation` finds `(` and `)` by lookup instead of a scan (it was a fifth of the time
as a character loop). Reviewer: the ratio is close to the 2x line and moves with machine load
(1.35x and 1.1–1.6x on the GitHub files alone in separate runs).

## Corpus

150 GitHub files (`test/corpus/github.json`), Prism's fixtures, and from this machine the root
zone data of `dns-root-data` (`root.hints`, `root.key`, `root.ds`). RosettaCode has no zone
files. No other zone files were found locally (`/nix/store`, `/usr/share`, home).
