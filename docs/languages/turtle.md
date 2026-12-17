# turtle

`src/languages/turtle.ts`: prism-turtle.js as Obsidian loads it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts turtle 3`) is prismjs
1.30.0's file. Prism's names: `turtle`, `trig` (the same grammar object). It requires no other
language; its inside grammars (`multiline-string`'s comment, `url`'s and `tag`'s punctuation,
`function`'s `local-name` and `prefix`) are its own. Greedy: `comment`, `multiline-string`,
`string`, `url`. SPARQL (`prism-sparql.js`) extends this grammar next, so the matchers are
exported (`comment`, `multilineString`, `string`, `url`, `prefixedName`, `number`,
`punctuation`, `keyword`, `wordsI`, `tag`) and so is the grammar (`turtle`). No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- `comment` (greedy) `#.*`: any `#`, also inside what would later be a URL or a prefixed name
  (`<a#b>` is no URL: the comment runs first and takes `#b>`; `<#me>` likewise).
- `multiline-string` (greedy, alias `string`)
  `"""(?:(?:""?)?(?:[^"\\]|\\.))*"""` (and the `'''` twin): each loop step takes at most two
  quotes and then one character that is no quote (any line break included) or `\` + a character
  that is no line terminator (`.`: U+2028 and U+2029 excluded). So the loop stops only at three
  quotes in a row, which close it (`"""a""""` closes on the first three of the four: one `"` is
  left over), or where nothing fits (`\` + a line break, `\` at the end, quotes at the end), and
  giving steps back never leaves three quotes at a step boundary: no other close exists. `\"""`
  inside does not close (the `\` escapes the first quote). `""""""` is an empty one. Its inside
  `comment` (`#.*`, not greedy) highlights a `#` to the line end inside the string.
- `string` (greedy) `"(?:[^\\"\r\n]|\\.)*"`, `'…'`: a raw `\r` or `\n` ends it unclosed (no
  match), a raw U+2028/U+2029 is fine; after a `\` anything but a line terminator. Tried after
  `multiline-string`, so `""` before a third quote is still a string where no `"""` matched.
- `url` (greedy) `<(?:[^\x00-\x20<>"{}|^`\\]|\\(?:u[\da-fA-F]{4}|U[\da-fA-F]{8}))*>`: no
space, control character (U+007F is allowed), `"{}|^`or backtick inside; a`\` only as
  `\uXXXX` or `\UXXXXXXXX`. Everything above U+0020 else is fine (`<é>`). `<>` is a URL.
- `function` (`i`, not greedy)
  `(?:(?![-.\d\xB7])[-.\w\xB7\xC0-\uFFFD]+)?:(?:(?![-.])(?:[-.:\w\xC0-\uFFFD]|%[\da-f]{2}|\\.)+)?`:
  the prefix characters exclude `:`, so a prefix matches only as the run of them right before a
  colon; the leftmost match starts at the first character of that run (from the fragment's
  start on) that is no `-`, `.`, digit or U+00B7 (`1a:b` gives `a:b`, `-.·x:` gives `x:`), or at
  the colon (`1:`, `-:`). The local name takes everything it can: `:` too (`x:a:b` is one
  token), `%XX` (hex, either case), `\` + a non-line-terminator (`x:\,`), but not a `-` or `.`
  first (`x:-y` is `x:` alone). `i` without `u` folds U+00B5 (µ) to U+039C, inside
  `[\xC0-\uFFFD]`: µ is a name character (checked against the regex for all 65,536 code units;
  it is the only difference). Inside, `local-name` is everything after the first colon (none
  when the colon is last), `prefix` the rest, with its `:` as punctuation.
- `number` (`i`) `[+-]?\b\d+(?:\.\d*)?(?:e[+-]?\d+)?`: a sign before a digit always starts it
  (the `\b` is between the sign and the digit: `x-1` gives `-1`); otherwise a digit with no word
  character before it (the character before the fragment counts: a sign there gives `1`, not
  `-1`). `1.` keeps its dot, `1e+` gives `1`, `1.2.3` gives `1.2` and `3` (`.` punctuation).
- `keyword[0]` `(?:\ba|@prefix|@base)\b|=`: `a` as a whole word (also `@a`: `@` is no word
  character, and keyword runs before `tag`), `@prefix`/`@base` before a non-word character
  (`@prefixes` is a tag), any `=`. `keyword[1]` `\b(?:base|graph|prefix)\b` with `i`: ASCII
  folding only (`ſ` and the Kelvin sign don't fold to ASCII without `u`).
- `tag` (`i`) `@[a-z]+(?:-[a-z\d]+)*`: a dangling `-` is left out (`@de-`).

## Planted bugs

Each bug was planted alone in a copy of `turtle.ts`, the suite (`test/parity/turtle.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                                   | Caught by                                                                    |
| ------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------- |
| multiline-string closes on the last three of four quotes (backtracking)               | `multiline-string[0]`, random tokens (all kinds), `trig`                     |
| number: the character before the fragment ignored for `\b` (lookbehind edge)          | `number[0]`                                                                  |
| string: only `\n` after `\` fails, not U+2028/U+2029/`\r` (escape rule)               | `string[0]`, random tokens                                                   |
| string: U+2028 ends a string like `\n` (line-terminator rule)                         | `string[0]`, random tokens                                                   |
| function: µ (U+00B5) not folded into `[\xC0-\uFFFD]` (case folding without `u`)       | `function[0]`, random tokens                                                 |
| function: U+00B7 allowed as the prefix's first character (lookahead)                  | `function[0]`, random tokens                                                 |
| the last-answer cache reused past the match's start (`from <= index + length`)        | random tokens, long random input, `trig`                                     |
| one memo for both triple-quote kinds                                                  | random tokens (all kinds); needed the long pieces (see below)                |
| one memo for both single-line quote kinds                                             | random tokens (all kinds); needed the long one-line pieces (see below)       |
| the triple-quote memo also records the position after the stop with the stop's result | not caught (see below)                                                       |
| keyword[1]: letters folded with `toLowerCase` (full Unicode) instead of ASCII only    | `keyword[1]`, random tokens; needed `prefİx` (İ, U+0130, lower-cases to `i`) |
| url: `\U` with four hex digits instead of eight                                       | `url[0]`, random tokens; needed `<\U1234>`, `<a\U0001>`                      |
| the last-answer cache reused for a search from one position before its start          | random tokens, long random input; needed `<'>''` (see below)                 |

The last three survived a review at first and are caught with the pieces named. The
last-answer one needs a greedy pattern searched again from one position before its cached
search, with its match starting at that very position (`<'>''`: the url swallows the first `'`
of a string, and `string` is searched again from the `'` right after the url, one before the
`''` it found before).

The two shared-memo bugs survived at first: memos only act on texts of 256+ characters and scans
of 65+ steps, and the random lines were short. Pieces of long lines with one quote kind over a
long string of the other (`"` + 70 characters + `'` + 70 + `'`) catch them now. The last one
survives: a scan of another alignment would have to land one character past a closing `"""`
(possible only through `\\"""` at a close that a later, earlier-starting rematch search scans
again); no input the pieces or I could build reaches it, and on `\"""` repeated (all scans fail,
so the poisoned value equals the true one) it only changes timing.

## Growth

`scripts/growth.ts turtle` (574 inputs) and probes by hand of units mixing openers (`"""'`,
`'''"`, `"'''`, `'"""`, `"""#`, `#"""`, `<"`, `"<`, `<'''`, `"""\` + line break, `"\` + line
break, unclosed constructs followed by others, …) at 4k and 16k characters, against Prism.

Fixed (linear; in `test/parity/turtle.test.ts`'s `growth` block, all quadratic in Prism):

- `\"""` repeated: every `"""` opener fails (the `\` before each escapes a quote of the next),
  each scanning to the end. A memoized scan records positions only after its 64th step, and the
  next opener's scan joins the previous one within two steps, so each opener still cost 64
  steps, and a Map of half the text's length made the large run's garbage collection slow
  (16k: 12.8 ms, 64k: 109 ms, 8.5x). `tripleBodyEnd` now records every position of a long scan
  (walking it again once it is known to be long) and looks every step up: 4x (12.6 ms → 49.8 ms).
  Prism: 16x.
- `'a\'`, `"a\"` (unclosed strings whose escaped quotes are openers too), `"""a"`, `'''a'`,
  `"\"""`, `"""\""`, `<'''`: linear through the memoized string scans and lookups (Prism 4x–16x).

Recorded (quadratic in Prism too: its own rematch cascade; each greedy match swallows a token,
the earlier greedy types are tried again, and their next matches swallow the next):

| Unit                      | 16k: ours / Prism   | 32k: ours / Prism     |
| ------------------------- | ------------------- | --------------------- |
| `"""'`                    | 518 ms / 3,774 ms   | 3,405 ms / 32,280 ms  |
| `'''"`                    | 618 ms / 4,274 ms   | 3,495 ms / 29,196 ms  |
| `"'''`                    | 516 ms / 3,875 ms   | 3,386 ms / 27,289 ms  |
| `'"""`                    | 514 ms / 3,624 ms   | 3,014 ms / 28,197 ms  |
| `"""a'`                   | 338 ms / 2,353 ms   | 1,834 ms / 18,723 ms  |
| `<a"b>"""a"b""c"""`       | 383 ms / 2,490 ms   | 1,573 ms / 18,065 ms  |
| `<a"b>\t"""x""`           | 215 ms / 1,212 ms   | 838 ms / 9,327 ms     |
| `<#me>"x\'''#c` + `\n'''` | 415 ms / 182 ms     | 1,691 ms / 702 ms     |
| `<'''>`                   | 1,480 ms / 9,250 ms | 8,229 ms / 58,659 ms  |
| `"<'''`                   | 284 ms / 2,864 ms   | 1,977 ms / 21,537 ms  |
| `'''">`                   | 313 ms / 3,167 ms   | 2,412 ms / 22,029 ms  |
| `x:'"""`                  | 234 ms / 2,515 ms   | 1,666 ms / 15,594 ms  |
| `'''\"""`                 | 819 ms / 17,310 ms  | 4,658 ms / 143,680 ms |
| `\"""'''`                 | 827 ms / 21,560 ms  | 6,264 ms / 146,882 ms |

The last six (measured later, same way) are the same cascade with the url opener (`<'''>`: `'`
is a URL character, so each url `<'''>` overlaps the triple-quoted string `'''><'''` found
before it and swallows it; its 4x ratio, 16x to 27x by run, is above the others', but Prism's
is higher still, about 17x to 36x) or another character between the two quote kinds (`\`, `x:`,
`>`). The growth search (pairs and random triples of quotes, `\`, `#`, `<`, `>`, `:`, …) finds
many more units of one triple-quote kind mixed with a quote of the other kind, all quadratic in
Prism too and slower there (Prism 25x–58x per 4x, ours 14x–20x).

(tsx, source build, single runs.) `check-language`'s growth search reports three more of the same
kind (triple quotes of one kind around quotes of the other), at 16k: `'''a''''a\'b'''` ours
16.6x 328 ms, Prism 47.3x 2,337 ms; `''''''a'b''c'''` ours 16.5x 293 ms, Prism 47.3x 2,175 ms;
`'''x''@en` ours 12.6x 109 ms, Prism 48.7x 735 ms. The matcher calls are as many as Prism's regex calls
(`"""'` at 32k: 5.3 million `multiline-string` searches), each O(1) or a lookup; the time is in
the engine (`matchGrammar`, node walks, garbage collection), which grows faster than the call
count on the first five (6x–7x for 2x the text; Prism 8x–9x). For review: the last row is
quadratic in both, but ours is about 2.4x slower than Prism there: 7 million calls each of
`comment`, `multiline-string`, `string` at 64k, and per call our engine and lookups
(`nextOccurrence`) cost more than Prism's regex `exec`. Greedy matchers remember their last
answer (`lastAnswer`: a search from a later start up to the last match's index has the same
answer), which saves about a fifth there.

With the pieces `<'>''` and `<">""` (added for a planted bug), `check-language`'s growth search
reports the same cascade with single-line strings and the url opener, at 16k: `<'>''` ours 18.2x
2,204 ms, Prism 61.9x 41,107 ms; `:b<'>''` ours 20.8x 1,556 ms, Prism 56.9x 20,306 ms;
`<'>''<a\u00g>"` ours 17.5x 148 ms, Prism 55.1x 1,603 ms (each url `<'>` swallows the opening
`'` of the string `'><'` found before it, and `string` finds the next one). Two more of the
triple-quote kind: `x:\,"""a\"` ours 17.8x 314 ms, Prism 35.8x 2,206 ms; `'"""x""` ours 18.8x
205 ms, Prism 37.3x 1,322 ms.

Found in SPARQL's review (docs/languages/sparql.md), the same in Turtle: `"""<'>` (the url
`<'>` swallowing a `'` between triple-quoted strings), at 4k → 16k ours 104–109 ms → 1,618–2,655
ms, Prism 211–265 ms → 9,058–9,842 ms (two runs, load average 11); at 32k ours 9.0 s.

## Speed

`check-language` (106 files, 2.0 M characters): warm ours 102.4 ms, Prism 87.8 ms (1.17x); cold
171.5 ms vs 129.5 ms (an earlier run: warm 95.5 vs 84.5 ms, 1.13x; after the review: warm 95 vs 81 ms, 1.17x).

## Corpus

No RosettaCode language for Turtle. 96 GitHub files (`test/corpus/github.json`, prepared
centrally), Prism's fixtures, and 3 local files (`test/corpus/turtle.txt`: rubberband's LV2
`.ttl` files and vamp-plugin-sdk's `.n3`, which is Turtle-compatible N3). This machine has no
other `.ttl`/`.trig` files.
