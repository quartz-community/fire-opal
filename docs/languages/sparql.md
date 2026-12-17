# sparql

`src/languages/sparql.ts`: prism-sparql.js as Obsidian loads it. Prism's names: `sparql`, `rq`
(the same grammar object). It requires `turtle`; no other component modifies it, and it has no
hook. The effective grammar (`scripts/dump-grammar.ts sparql 3`) is prismjs 1.30.0's file:
`extend('turtle', { boolean, variable })`, then `insertBefore('sparql', 'punctuation', { keyword })`.

Order: `comment`, `multiline-string`, `string`, `url`, `function`, `number` (Turtle's, unchanged),
`keyword` (SPARQL's three patterns: `insertBefore` drops Turtle's `keyword` and puts SPARQL's
before `punctuation`), `punctuation`, `boolean` (now with `i`), `tag` (Turtle's), `variable`
(new, greedy, last). Greedy: `comment`, `multiline-string`, `string`, `url`, `variable`.

Turtle's grammar entries are reused as they are (`turtle.comment`, …, `turtle.tag`): Prism's
`extend` deep-copies them with the same regexes, flags, aliases and insides, and the suite checks
the insides against Turtle's (`inside, Prism has turtle's …`). Turtle's `lastAnswer` (a greedy
matcher's cache, keyed by the text) is shared too: it depends only on the text and the start.

## Shared files

`docs/languages/turtle.md`: one paragraph records `"""<'>` (found in review, same in both
languages). `src/languages/turtle.ts`: `lastAnswer` is now exported (`export` added, nothing
else changed), so the greedy `variable` can use the last-answer cache. `src/languages/registry.ts`
(generated).

## Prism quirks reproduced

- Turtle's `=` keyword and `@prefix`/`@base` keyword are gone (SPARQL's `keyword` replaces
  Turtle's whole): `=` is plain text, `@prefix` a `tag`.
- `keyword[0]` `\b(?:A|ADD|…|WHERE)\b` with `i` (no `u`): every alternative is word characters
  only, so with `\b` on both sides a match is a whole run of word characters (no word character
  before it, also before the fragment's start) that is one of the words, in any ASCII case
  (`select`, `a`, `Select`). `ſelect` (U+017F) and `SELİCT` don't fold: `\w` is ASCII, so these
  aren't even one run.
- `keyword[1]` (function names) the same, and only before `\s*\(` (any `\s`: U+00A0, U+2028,
  line breaks: `COUNT\n(`); `\s` takes no `(`, so the greedy `\s*` never gives back. Mixed-case
  entries (`isBLANK`, `sameTerm`) match in any case too (`ISIRI(`, `isiri(`).
- `keyword[2]` `\b(?:BASE|GRAPH|PREFIX)\b` with `i`.
- `boolean` `\b(?:false|true)\b` with `i` (`TRUE`, `False`).
- `variable` (greedy) `[?$]\w+`: the leftmost `?` or `$` followed by a word character (`??x` gives
  `?x`, `?é` and `?-x` nothing). Greedy and last: a variable swallows the `keyword`, `number`,
  `boolean` or `function` token found inside its word (`?select`, `?1`, `?true`, `?a:b` gives
  `?a` and then `:b` again as a `function`), and Prism rematches the earlier types on what is
  left (see Growth).
- Everything else is Turtle's (docs/languages/turtle.md).

## Planted bugs

Each bug was planted alone in `sparql.ts` (saved first, restored from the copy with `cp`, compared with
`cmp`), and `test/parity/sparql.test.ts` run:

| Bug                                                                                         | Caught by                                                                |
| ------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ |
| `(?=\s*\()`: only space, tab and `\n` skipped (line-terminator / `\s` rule)                 | `keyword[1]`, random tokens (all kinds), `rq`                            |
| `\b` before a word: the character before `from` ignored (lookbehind edge)                   | `keyword[0]`, `keyword[1]`, `keyword[2]`, `boolean[0]`                   |
| the first letter looked up without folding (case folding)                                   | every keyword pattern, `boolean[0]`, random tokens, real files           |
| mixed-case list entries (`isBLANK`, `sameTerm`) not lower-cased (case folding, first build) | `keyword[1]`, random tokens, real files                                  |
| `variable`: `??x`/`?$x` start at the first `?` (leftmost / backtracking)                    | `variable[0]`, random tokens, real files                                 |
| the longest word excluded (`e - i < longest`, first build: off by one)                      | `keyword[0]`, `keyword[1]`, random tokens, real files                    |
| letters folded with `toLowerCase` (full Unicode) instead of ASCII only                      | not caught: equivalent (a run is `\w`, ASCII only, so both agree)        |
| review: `variable`'s cache returns the last match for a start inside it (`from < end`)      | `cached matchers` `variable[0]` (added: survived the suite before)       |
| review: `variable`'s cache drops its `from >= lastFrom` bound once it has a match           | the growth tests (review's run); now `cached matchers` `variable[0]` too |
| review: last letter of keywords/function names not compared                                 | caught (review's run)                                                    |
| review: `(?=\s*\()` taken as true at the fragment's end                                     | caught (review's run)                                                    |
| review: `$` followed by a digit not a variable                                              | caught (review's run)                                                    |

The first review plant survived the whole suite: the suite calls each matcher once per text, and
`variable` is the last pattern, so no rematch retries it and within one tokenize its searches
only move forward: equivalent for tokens (0 differences in 6,321 texts), not for the matcher.
`test/parity/sparql.test.ts` now also searches each text several times with each greedy
(cached) matcher, from starts in random order (just after the last start, inside the last
match, backwards, anywhere), against the regex; both cache plants fail it.

Turtle's patterns (reused unchanged) have their own planted bugs in docs/languages/turtle.md.

## Growth

`check-language`'s growth search (740 inputs) and probes by hand (`?`/`$` with keywords, numbers,
names, strings of each kind, urls, comments, unclosed constructs, Turtle's cascade units with a
variable in them) at 4k and 16k characters against Prism.

Fixed or linear from the start (in `test/parity/sparql.test.ts`'s `growth` block; quadratic in
Prism: each variable swallows the token found inside its word, and Prism rematches every earlier
type on the rest). At 16k: ours / Prism.

| Unit    | Ours        | Prism          |
| ------- | ----------- | -------------- |
| `?a`    | 3.2x 6.7 ms | 11.1x 102.9 ms |
| `?1`    | 5.6x 9.4 ms | 12.1x 116.3 ms |
| `a ?`   | 4.6x 5.4 ms | 14.3x 77.4 ms  |
| `x:?a`  | 3.6x 7.2 ms | 10.1x 72.4 ms  |
| `?a<`   | 4.1x 6.2 ms | 14.1x 208.5 ms |
| `$1x`   | 3.8x 4.5 ms | 13.7x 74.3 ms  |
| `"?a\n` | 2.5x 3.4 ms | 14.8x 125.2 ms |

`isBLANK` + U+2028 repeated (review): linear here (16k 5.0 ms, 64k 5.6 ms), quadratic in Prism
(216 ms, 3,407 ms): Turtle's prefixed-name regex backtracks over its `\xC0-\uFFFD` run, which
U+2028 is in. In the growth block too.

(The growth tests measure from 16k characters up to where the small run takes 20 ms; single-run
ratios at 4k→16k are noisy for the short ones.) `variable` finds `?` and `$` by lookup and is
wrapped in Turtle's `lastAnswer`, so the many searches Prism's rematches make are O(1) each.

Recorded (quadratic in Prism too: Turtle's own rematch cascade, docs/languages/turtle.md; a
variable between the quote kinds doesn't change it). At 16k (4x of 4k):

| Unit        | Ours              | Prism             |
| ----------- | ----------------- | ----------------- |
| `<'>''`     | 15.5x 2,622 ms    | 59.2x 43,367 ms   |
| `STR(<'>''` | 19.4x 1,052 ms    | 51.8x 12,586 ms   |
| `?a<'>''`   | 14.9x 1,423 ms    | 46.5x 20,091 ms   |
| `<?a'>''`   | 17.1x 1,287 ms    | 46.5x 19,059 ms   |
| `?a"""'`    | 15.7x 186 ms      | 39.4x 1,768 ms    |
| `"""?a'`    | 15.2x 192 ms      | 54.9x 2,158 ms    |
| `'?a"""`    | 18.0x 260 ms      | 48.2x 2,261 ms    |
| `$a'''"`    | 16.9x 188 ms      | 44.5x 1,654 ms    |
| `?a:'"""`   | 16.2x 143 ms      | 41.8x 1,221 ms    |
| `"""<'>`    | 15x–18x 1.6–1.9 s | 38x–45x 8.3–9.4 s |

The first two are what `check-language` reports (REVIEW); the rest are hand probes. Ours is 8x
to 16x faster than Prism on each. `"""<'>` (found in review; Turtle gives the same numbers) is
the triple-quoted kind of the url cascade: each url `<'>` swallows a `'`, the string types are
tried again, and the `"""` scan runs to the next opener; two runs each at 4k and 16k (load
average 11), ours 106–125 ms → 1,593–1,882 ms, Prism 184–246 ms → 8,296–9,406 ms; at 32k ours
8.8 s (Prism was not run). Tokens equal Prism's. Like Turtle's other cascades (turtle.md) it is
left as Prism's algorithm: fixing it means a single-pass stage that reproduces the cascade.

A run of `check-language` under heavy load (load average 27) also reported a dozen inputs
at about 6 ms (`}`, `ADD^^`, `SUM(ASC's'`, `@en-gb-1990`, …: ours 8x to 10x, Prism 1x to 12x).
Probed again at 16k→64k they are 1x to 5.5x (Prism 1x to 4.3x), and `}` and `{` at 64k→256k
5.6x to 7.5x against Prism's 4.6x to 6.2x (one token per character: allocation and garbage
collection, in both): noise, not superlinear matching. The run after the review (load average 15 to 18) flagged three more of
that size (`UUIDSELECT?s a ?type ; rdfs:label $label .` + line break, `OPTIONAL { … }` +
`=DROP`, `ÿ@prefixVALUES`: ours 10x to 15x at 5 to 10 ms); warm at 16k → 64k → 256k they are
2.0 → 8.8 → 35.5 ms, 2.0 → 12.8 → 48.4 ms and 3.0 → 12.0 → 43.4 ms: linear.

## Speed

`check-language` (159 files, 868k characters): warm ours 38.2 ms, Prism 25.7 ms (1.48x); cold
88.7 ms vs 47.4 ms. The first build (a string built per word run, Turtle's `wordsI` for
`keyword[2]` and `boolean`) was 1.94x; the keyword matchers now look a run up by its first letter
(folded) and length before comparing, and all four word patterns use that matcher.

## Corpus

No RosettaCode language for SPARQL. 150 GitHub files (`test/corpus/github.json`, prepared
centrally) and Prism's fixtures; this machine has no `.rq`/`.sparql` files (searched
`/nix/store`, `/usr/share`, `~`), so `test/corpus/sparql.txt` lists none (a comment says so).

## For review

- The variable cache (`lastAnswer`) is Turtle's, shared by both languages' grammars; it keys on
  the text, and its answer depends only on the text and the start, so sharing is safe.
- `keyword` patterns are not greedy: they scan their fragment once per pass, like Prism's regex.
