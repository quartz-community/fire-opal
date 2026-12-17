# PC-Axis

`src/languages/pcaxis.ts`, from `prism-pcaxis.js` (alias `px`; no other component changes it, no
hook). Token types in Obsidian's order: `string` (`"[^"]*"`), `keyword` (greedy, lookbehind
`(?:^|;)\s*`, with `keyword`, `language` and `sub-key` inside), `operator` (`=`), `tlist`
(greedy, with `function`, `property`, `string`, `punctuation`, `operator` inside),
`punctuation` (`[;,]`), `number` (lookbehind `^|\s`), `boolean` (`NO|YES`). No pattern has a
flag, so `^` is the start of the whole text for the greedy patterns and of the fragment for the
others.

## Prism quirks reproduced

- **Keywords start only at the start of the text or after a `;`** (no `m` flag): a key on the
  second line of a file is a keyword only because the line before ends in `;`. Any `\s` between
  the `;` and the name is skipped (U+00A0, U+2028, `\v` too) and isn't part of the token.
- **Key names are `[-A-Z\d]+`, upper case only**: `a=` and `Aa=` are no keywords (`Aa=` has no
  keyword at all: the name must be followed by `[`, `(` or `=` after spaces). Every choice in
  the keyword regex is forced (a name character given back leaves a name character where `[`,
  `(` or `=` is needed; an optional group that could match but is skipped leaves its `[` or `(`
  where `=` is needed), so the matcher has no backtracking.
- **The keyword needs `=` after it** (lookahead, `\s*` first): `;A("x")` without `=` is no
  keyword; `;A ("x")("y")=` is none either (one sub-key group only).
- **The keyword swallows strings** (it is greedy, `string` comes first): `VALUES("region")=`
  gives one keyword whose `sub-key` has a `parameter` (alias `property`) for `"region"`.
- **`sub-key` is everything after the name and language** from its first non-space character
  (`^(\s*)\S[\s\S]*`); its `punctuation` is `(` only at its start, `)` only at its end, and every
  `,`.
- **`language`'s punctuation is `[` at its start and `]` at its end** (`^\[|\]$`), the name in
  between is `property` (`[-\w]+`).
- **`TLIST` has two item forms**: a list of `"…"` items, or one range `"a"-"b"`; both share the
  first item, and the range needs its `-` right after that first item (`TLIST(A1,"1","2"-"3")`
  is no tlist), with no space before it (`TLIST(A,"1" -"2")` is no tlist), while the list form
  allows spaces before every `,` (`TLIST(A1, "1" , "2")` is one). `TLIST` needs no boundary before it (`XTLIST(A1)` has one).
- **Numbers need a space or the start before them and a space or the end after them**
  (`(^|\s)…(?!\S)`): `1.` and `1a` and `-4` are no numbers; `12.34.5` none either (the digits
  can't give anything back usefully: the fraction is taken or the `.` stays where `(?!\S)`
  refuses it).
- **Booleans have no boundaries**: `NO` in `NOTE` and `YES` in `NOYES` are booleans where nothing
  earlier took them (`NOTE` is mostly a keyword already).

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught by the first run, no
pieces needed adding:

| Bug                                                                                       | Caught by                                                         |
| ----------------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| tlist's range `-"…"` accepted after the last list item, not only the first (backtracking) | `tlist[0]`, random input (all kinds), `px` alias                  |
| number's lookbehind `\s` taken before `from` (lookbehind edge)                            | `number[0]`                                                       |
| sub-key `)` punctuation anywhere, not only at the end (`\)$`: an anchor rule)             | `keyword[0] > sub-key[0] > punctuation[0]`                        |
| key names accept lower case (case rule: `[-A-Z\d]`)                                       | `keyword[0]`, `keyword[0] > keyword[0]`, random input, real files |
| the `=` lookahead skips only ASCII spaces (line-terminator / `\s` rule)                   | `keyword[0]`, random input with other whitespace, long input      |

An independent review planted eight more; six were caught. Two survived, and pieces were added
until the suite caught them (both are real differences, not equivalent):

| Bug                                                                          | Pieces added                                            | Caught by                                        |
| ---------------------------------------------------------------------------- | ------------------------------------------------------- | ------------------------------------------------ |
| C: tlist's range accepts spaces before `-` (`"1" -"2"`)                      | `TLIST(A,"1" -"2")`, `TLIST(A, "1"\t-"2" )`, `" -"`     | `tlist[0]`, random input (all kinds), `px` alias |
| H: tlist's item loop without `\s*` before later commas (`listEnd(…, false)`) | `TLIST(A1, "1" , "2")`, `TLIST(A1,"1","2" ,"3")`, `" ,` | `tlist[0]`, random input (all kinds), `px` alias |

The earlier pieces only put a space before the first item's comma (checked outside the item
loop) and never between an item and `-`.

(The grammar has no escapes: `"[^"]*"` ends at the next quote, backslashes or not.)

The coverage gate first failed on `tlist[0] > property[0]` (645 hits): pieces such as `(A1`,
`( M1`, `( Q1 ` were added (weighted) so that fragments start with a parenthesis.

## Growth

Nothing superlinear found, in Prism or ours. The sub-key list `(?:,\s*"[^"]*")*` and tlist's
`(?:\s*,\s*"[^"]*")+` are memoized anyway (`pcaxis-keyword-items`, `pcaxis-tlist-items`: where
an item loop ends doesn't depend on where it started). Every quote search uses `nextOccurrence`
(keyword and tlist are greedy). The check's growth search reported one input,
`;A("x")=NOTE("a","b")=YES;NOYES` (8.9x, at 6 ms: timer noise); by hand it is linear (tsx,
best of 3, ms):

| Unit                              | Ours 16k / 64k / 256k | Prism 16k / 64k / 256k |
| --------------------------------- | --------------------- | ---------------------- |
| `;A("x")=NOTE("a","b")=YES;NOYES` | 8.9 / 12.2 / 66.0     | 4.8 / 15.5 / 51.6      |
| `;A("x","y","z"`                  | 1.5 / 7.1 / 42.0      | 0.9 / 5.9 / 26.3       |
| `TLIST(A, "1", "2"`               | 1.3 / 4.5 / 24.4      | 0.6 / 2.4 / 20.8       |
| `;A("",`                          | 5.0 / 13.5 / 50.6     | 3.8 / 5.4 / 35.9       |
| `TLIST `                          | 0.5 / 1.9 / 7.8       | 0.1 / 0.2 / 0.8        |

Rematch cascades probed by hand (strings before keyword openers, unclosed sub-key lists before
tlists and the reverse, `"` alone, `;` + spaces, `;A[b]` without `=`): all linear in both. These
three are in `test/parity/pcaxis.test.ts` (`growth`).

Ours is up to ~10x slower than Prism on texts that are nothing but failed starts (`TLIST `,
`TLIST(`, ` 1.` repeated: Prism's native regex search skips them faster than a JavaScript loop),
still linear and a few milliseconds at 256k characters. On the corpus it is within 2x (below).

## Speed

`check-language` (57 files, 348,758 characters): warm 17.7 ms ours, 14.3 ms Prism (ratio
1.24); cold 50.4 / 37 ms. The first run gave 1.26. The growth search (489 inputs) reported
nothing on its second run.

## For a reviewer

- Real PC-Axis code is thin: no RosettaCode language, and of the 52 GitHub files listed for
  `pcaxis` only `g0v/twstat`'s (11, Big5 bytes read as text) are PC-Axis; the `.px` files of
  `arsv/perl-cross`, `arsv/minibase`, `ikicic/skoljka` and others are Perl or other formats (still
  parity-tested). No PC-Axis files exist on this machine, so `test/corpus/pcaxis.txt` lists none.
