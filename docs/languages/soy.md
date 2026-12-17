# soy

`src/languages/soy.ts`: prism-soy.js (Soy, Closure Templates) as Obsidian loads it. No other
component changes it; the effective grammar (`scripts/dump-grammar.ts soy 3`) is prismjs 1.30.0's
file. Prism knows it only as `soy` (no aliases). Its only inside grammars are its own
(`command-arg > punctuation`, `variable > string|number|punctuation`); it requires
`markup-templating`, whose hooks it uses, and the code around the tags is markup.

## How it tokenizes

prism-soy.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every Soy tag
becomes a placeholder (`___SOY0___`), the code is tokenized as **markup**, and each tag is put back
as a `soy` token (alias `language-soy`) holding the tag tokenized with this grammar. So the grammar
only ever runs on a tag. `definition.tokenize` is `tokenizeTemplating` with the tag finder and
the filter below (no shared file changed).

### The tag pattern (`soyTags`)

`soyPattern` is `/\{\{.+?\}\}|\{.+?\}|\s\/\/.*|\/\*[\s\S]*?\*\//g`.

- Each alternative starts with a different character (`{`, whitespace, `/`), so the leftmost of
  the three alternatives' own leftmost matches is the match.
- At a `{`: `{{…}}` first (to the first `}}` at least three characters after the `{`, with no line
  terminator before it: `.` excludes `\n`, `\r`, U+2028, U+2029), then `{…}` (to the first `}` at
  least two on, same rule). `{{}}` is no `{{…}}` but `{{}` is a `{…}` tag (`.+?` takes the second
  `{`), and `{{a}` is too. A `{` whose line has no `}` is no tag.
- `\s\/\/.*`: the whitespace character before `//` is part of the tag (the tag text starts with
  it; the grammar's `comment[1]` lookbehind then sees it). `a//b` is no tag.
- `/*` to the first `*/`; an unclosed one is none (and no later `/*` closes either).
- Every search (`{`, `}`, `}}`, line ends, `//`, `/*`, `*/`) and each alternative's leftmost
  result is kept between calls: the starts only grow, and an alternative's result from `x`
  stands for every later start up to it. Prism's regex searches each `{` to its line's end and
  each `/*` to the text's end (see Growth).
- `test/parity/soy.test.ts` compares `soyTags` with `soyPattern` itself, match after match, on
  20,000 random texts.

### The `{literal}` filter

Same as Smarty's: a match equal to `{/literal}` ends literal mode; in literal mode a match is left
as text; a match equal to `{literal}` starts it (and is itself a tag). Only the exact texts count
(`{literal }`, `{/literal x}` are ordinary tags). A new state for each text.

## Prism quirks reproduced

- `delimiter` (`^\{+\/?|\/?\}+$`, no `m`, not greedy): `^` and `$` are the fragment's edges, so
  the opening run is only taken at the tag's start, the closing run only at the fragment's end
  (after earlier tokens cut the tag, at the end of the last fragment). Inside a fragment that
  ends in `}`s, the leftmost start at `from` or later wins (`a}}` from 2 gives `}`).
- `command-arg`, `parameter`, `keyword[0]` share the lookbehind `\{+\/?…`: it starts at the first
  `{` of a run (all `{` are taken, then a `/`); `command-arg`/`parameter` allow any `\s*` (line
  breaks too) before the name, `keyword[0]` only `[^\S\r\n]*` (U+2028, U+00A0, `\v` are fine).
- `keyword[0]` has no `\b` after the name: `{callx` gives `call`, `{ifx` `if`, `{elsey` `else`,
  `{lbx` `lb`. Alternatives are tried in order: `else(?:if)?` → `elseif` before `else`,
  `@?param\??` → `@param?`, `@param`, then without `@` (`{@ param` is no keyword: `@` then a
  space). `{\n}`, `{\r}`, `{\t}` (backslash and letter) are keywords.
- `command-arg`/`parameter`: the argument is the whole `[\w.]+` run after the spaces (`\.?` gives
  its `.` back to `[\w.]+` when only dots follow: `{call .}` is `.`). `{callx y}` has no
  command-arg, but `call` is still a keyword.
- `variable` (`\$[^\W\d]\w*(?:\??(?:\.\w+|\[[^\]]+\]))*`): `[…]` runs to the first `]`, across
  line breaks, and needs one character inside (`$a[]` is `$a`); a `?` is only taken with the step
  after it (`$a?` is `$a`, `$a?.b` all of it). Inside, strings are greedy, numbers and `[].?`.
- `string`: one pattern for both quotes (back-reference), so there is no cascade between quote
  kinds (unlike Smarty). A backslash takes any character, and `\r\n` as one; a bare `\r`/`\n`
  ends it unclosed, a bare U+2028 doesn't.
- `number` (`\b\d+(?:\.\d+)?(?:[eE][+-]?\d+)?\b|\b0x[\dA-F]+\b`, no `i`): runs are taken whole,
  optional parts tried taken first: `1.5x` is `1` (fraction given back for a `\b` before `.`),
  `1e5x` is nothing, `0x1F` a number, `0xff` none (hex is upper-case only), `0X1` none.
- `function[1]` (`(\|[^\S\r\n]*)\w+`): `|` then inline spaces then the word run; `|\nid` none.
- `operator`: `?:` before `?`, `<=`, `>=`, `==`, `!=` (a lone `!` is none), `and`/`not`/`or` as
  whole words only.

## Planted bugs

Each planted alone in a copy of `soy.ts` (saved first and restored with `cp`),
`test/parity/soy.test.ts` run:

| Bug                                                                                    | Caught by                                                       |
| -------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| number: no fallback from `1.5` to `1` when no `\b` follows the fraction (backtracking) | `number[0]`, `variable > number[0]`, random tokens (all suites) |
| `comment[1]`: the lookbehind whitespace may be at `from - 1` (lookbehind edge)         | `comment[1]`                                                    |
| string: a backslash before `\r\n` takes only the `\r` (escape rule)                    | `string[0]`, `variable > string[0]`                             |
| tag pattern: only `\n` ends `.` (`\r`, U+2028, U+2029 don't: line terminators)         | the tag pattern test, random tokens (all suites)                |
| hex digits also `a-f` (as if the regex had `i`: case folding)                          | `number[0]`, `variable > number[0]`, random tokens              |
| `{/literal` + anything ends literal mode                                               | random tokens, long random tokens                               |
| `{literal}` state kept from one text to the next (one filter for all)                  | random tokens, long random tokens, real files                   |
| one memo for both quote kinds' string scans                                            | long random tokens (after adding pieces)                        |

All were caught on the first run but the last. Unlike Smarty's, `memoized` records every
position a long scan passes, so a double-quoted scan that fails at a tag's end over a closed
single-quoted string poisons the single-quoted scan's lookups. The long random suite had no tag of
256+ characters with such a string; it now has `{"x '` + 280 characters + `'}` and the reverse,
which catch it.

An independent review planted 15 more (keyword alternation order, U+2028 in inline spaces, a
trailing `?` on a variable, `comment[1]`'s line end, the delimiter's `/`, `{{}}` and line ends in
the tag pattern, `0X`, U+00A0 in `\s+`, `.` in a command argument, a backslash before a lone `\r`,
a lone `!`, the lookbehind edges of `\w+(?=X)` and `^`): all were caught.

## Growth

`scripts/growth.ts soy` (check-language) reported, on the first run, 4 of 724 inputs as REVIEW: `{{a}` (ours 8.1x),
`{@ param a}` (9.6x), `{delpackage pkg}` (10.7x), `{/switch}` (8.7x), at 10 to 27 ms. At sizes
where the timer doesn't decide the ratio ours is linear (below). The final run reported none (0 of 724). After the review, one run at a load average of ~45 reported 12 inputs at 6 to 11 ms (8.1x to 10.2x); at 16k to 1M characters each grows 3.6x to 5.3x per 4x (e.g. `{namespace .a}$_a` 26 / 133 / 508 ms at 64k / 256k / 1M), and the next run reported none. No superlinear input of ours was
found, so nothing had to be fixed; the inputs where Prism is quadratic or overflows are in the
`growth` block of `test/parity/soy.test.ts`.

By hand (repeat unit at 4k, 16k and 64k characters; ms CPU, best of three for ours, two for
Prism, machine under load; "overflow" = `RangeError: Maximum call stack size exceeded`):

| Unit               | Ours 4k | Ours 16k | Ours 64k | Prism 4k | Prism 16k | Prism 64k |
| ------------------ | ------- | -------- | -------- | -------- | --------- | --------- |
| `{{a}`             | 7.6     | 6.9      | 62.9     | 7.0      | 187.2     | overflow  |
| `{{{`              | 0.2     | 0.3      | 1.2      | 7.3      | 127.5     | 2519      |
| `/*{`              | 0.0     | 0.2      | 0.7      | 2.5      | 47.9      | 590       |
| `{/*`              | 0.0     | 0.2      | 0.7      | 3.1      | 44.9      | 738       |
| `/* //`            | 0.6     | 0.3      | 0.7      | 2.5      | 22.4      | 230       |
| `{ //}`            | 1.4     | 8.0      | 42.5     | 4.9      | 147.4     | overflow  |
| `{{ //}`           | 5.3     | 9.7      | 36.1     | 6.5      | 118.7     | overflow  |
| `{" //"}`          | 5.2     | 8.8      | 29.8     | 10.6     | 77.0      | overflow  |
| `{$a[`             | 0.1     | 0.1      | 0.4      | 2.7      | 14.9      | 246       |
| `{@ param a}`      | 3.5     | 4.9      | 17.1     | 1.8      | 21.9      | overflow  |
| `{delpackage pkg}` | 2.5     | 7.7      | 13.0     | 6.3      | 10.7      | 198       |
| `{/switch}`        | 1.7     | 5.1      | 24.8     | 3.1      | 34.6      | overflow  |

At 256k: `{{a}` 179 ms, `{@ param a}` 76 ms, `{delpackage pkg}` 95 ms, `{/switch}` 110 ms (ours;
Prism overflows). Prism's quadratic ones are its regex searching from every `{` to the line's end
and from every `/*` to the text's end; its overflows are markup-templating's after-tokenize walk,
which recurses once per tag in the same markup string (ours puts the tags back in a loop).

Inside one long tag (`{` + unit × n + `}`), Prism is quadratic where a string or a `$a[` starts at
every repeat and nothing closes it before the tag's end: its regex scans to the end from each
start. Ours memoizes the string body (`stringEnd`) and looks the `]` up (`nextOccurrence`). These
are in the second growth block of `test/parity/soy.test.ts` (`growth` repeats the unit alone,
which makes no tag here, so that block wraps it in `{…}`). Ms CPU, ours best of two (warm), Prism
one run:

| Unit (in one tag)  | Ours 16k | Ours 64k | Ours 256k | Ours 1M | Prism 4k | Prism 16k | Prism 64k |
| ------------------ | -------- | -------- | --------- | ------- | -------- | --------- | --------- |
| `\'"` (`{…}`)      | 4.8      | 14.4     | 80.9      | 358     | 19.4     | 95.7      | 1056      |
| `$a[` (`{…}`)      | 5.8      | 55.2     | 223       | 972     | 7.2      | 57.8      | 879       |
| `" $a['` (`{…}`)   | 6.5      | 13.9     | 110       | 506     | 17.6     | 29.0      | 356       |
| `" $a['` (`{{…}}`) | 7.5      | 22.9     | 117       | 473     | 2.3      | 24.0      | 454       |

The reviewer measured Prism at 256k: `\'"` 18.3 s, `" $a['` 6.0 s. In `\'"` each quote follows a
backslash, but the string regex can still start at it, and that string never closes. Removing
the string memo makes the first case fail (49 ms -> 782 ms, 16x), a plain loop for the `]` the
`$a[` cases (15x).

Rematch cascades, probed by hand (units mixing openers inside one long tag, `{` + unit × n + `}`,
at 4k and 16k: `'"'`, `"'"`, `' //`, `" //'`, `" //"`, `" // "`, `' //' `, `" //' //"`,
`$a["]'`, `"{'`, `{param `, `{{ call a`, `| `, `a=`, `1.5e`, `a(`; and `{{` + `'"'` + `}}`,
`/*` + `'"'` + `*/`): all linear for ours and Prism (16k: ours 0.2 to 3.7 ms, Prism under 45 ms).
(The first probe listed `$a[` here as linear from 4k and 16k only; at 64k Prism's 879 ms shows it
is quadratic, above.) There is one string pattern for both quotes, so the cross-quote cascades
of Smarty don't exist here; `comment[1]` swallowed by a string only rematches within its line,
and every tag is one line (`{…}`, `{{…}}`) or a block comment the first pattern takes whole.

Some quote runs in one long tag grow a little faster than linear for ours, and are slower than
Prism there (not quadratic for either, so not a growth case): `{` + `'"'` × n + `}` 3.4 / 8.4 /
38.8 / 185 ms at 16k / 64k / 256k / 1M (Prism 0.8 / 13 ms at 16k / 64k), `{$a["` + `'` × n + `]}`
3 / 15 / 82 / 394 ms (Prism 10 / 51 ms at 64k / 256k): 4.3x to 5.5x per 4x, the memo tables and
the garbage collector, well under the 8x gate.

## Speed

check-language (163 files, 0.92 M characters):

```
{"language":"soy","files":163,"chars":921553,"coldMs":{"ours":273.8,"prism":218.6},"warmMs":{"ours":140.2,"prism":143.1},"warmRatio":0.98}
```

## For a reviewer

- Real Soy: no RosettaCode language and no `.soy` files on this machine (searched `/nix/store`,
  `/usr/share`, `~`); `test/corpus/soy.txt` only says so. The 150 GitHub files in
  `test/corpus/github.json` (Closure Templates itself, plovr, soynode, Liferay's metaljs.com,
  Jira/Confluence blueprints, …) and Prism's 13 fixtures are the real code; 16 of the GitHub
  files (two `seanpm2001` repositories) are mostly license texts saved as `.soy`, which test less.
- The tag pattern's caches (`searcher`, `lineEnds`, `remembered` in `soyTags`) assume ascending
  starts, which `buildPlaceholders` gives; a smaller start recomputes, so they stay correct
  otherwise too.
