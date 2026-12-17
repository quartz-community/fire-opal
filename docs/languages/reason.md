# Reason

`src/languages/reason.ts`, from `prism-reason.js` as Obsidian loads it: clike extended, no other
component changes it, no hook. Token types in Obsidian's order
(`scripts/dump-grammar.ts reason 3`): clike's two comments (greedy), `string` (greedy), `char`
(greedy), `constructor`, `label` (alias `symbol`; these three are inserted before `class-name`),
`class-name`, `keyword`, clike's `boolean`, clike's `number`, `operator`, clike's `punctuation`.
clike's `function` is deleted.

The comment, boolean, number and punctuation regexes are clike's exactly, so they are clike's
matchers (`clikeMatchers`); the string body is clike's `quotedEnd` (for `"` only). No shared file
changed apart from `registry.ts` (generated).

## Prism quirks reproduced

- **`string`** (`"(?:\\(?:\r\n|[\s\S])|[^\\\r\n"])*"`): double quotes only (`'` is `char`'s). A
  backslash takes `\r\n` as one escape and any other character alone; `\r` and `\n` end it
  unclosed, U+2028/U+2029 don't. A quote whose line ends before its close is skipped and the
  next `"` tried (`"a` LF `"b"` gives `"b"`).
- **`char`** (`'(?:\\x[\da-f]{2}|\\o[0-3][0-7][0-7]|\\\d{3}|\\.|[^'\\\r\n])'`, no `i` flag):
  - each alternative has a fixed length and must be followed by `'` at once; when one fails the
    regex backs off to the next: `'\x'` and `'\o'` are `\\.` chars, `'\x41'`, `'\o377'` and
    `'\123'` are escapes, `'\x4'`, `'\12'`, `'\1234'` and `'\o477'` are nothing.
  - the hex digits are lowercase only: `'\xFF'` is no char, `'\xff'` is.
  - `\\.` excludes all four line terminators (`'\` U+2028 `'` is no char), while the plain
    `[^'\\\r\n]` takes U+2028 and U+2029 (`'` U+2028 `'` is a char). `''` and `'''` are none.
  - A type variable `'a` with no closing quote falls to `operator` (`'` is one) and the name;
    `('a)` and `'a'` differ.
- **`constructor`** (`\b[A-Z]\w*\b(?!\s*\.)`): a whole word starting with an ASCII uppercase
  letter that is not followed by `.` behind any `\s` (line breaks, U+00A0, U+2028 included):
  `List.map`, `List .map` and `List` LF `.map` leave `List` to `class-name`. Giving back part of
  the word leaves a word character before the `\b`, so the whole word is the only candidate
  (`Ab.` is no constructor, not `A`). `ÉA` gives `A` (`É` isn't `\w`); `_A`, `aB`, `1A` nothing.
- **`label`** (`\b[a-z]\w*(?=::)`, alias `symbol`): a whole word starting with an ASCII lowercase
  letter right before `::` (no space). `A::` is a constructor, `_a::` nothing.
- **`class-name`** (`\b[A-Z]\w*`): what `constructor` left (uppercase words before a `.`).
- **`keyword`**: alternatives in order with a closing `\b`: `in` fails on `include`, which then
  matches; `do` on `done`/`downto`, `fun` on `function`/`functor`.
- **`operator`**: `->` comes before `-.` (so `->` is one), `|>` before `|`, `=(?:==?|>)?` takes
  `===`, `==`, `=>` (`====` is `===` then `=`); `..` and a lone `:` are no operators (`..` is two
  punctuation dots, `:` punctuation); `'` and `` ` `` are operators. The word operators (`asr`,
  `land`, `lor`, `lsl`, `lsr`, `lxor`, `mod`) need `\b` on both sides: `lands`, `xmod`, `Mod`
  are none.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`), suite `test/parity/reason.test.ts`:

| Bug                                                                   | Caught by                                       |
| --------------------------------------------------------------------- | ----------------------------------------------- |
| a failed `\x..` escape doesn't back off to `\\.` (backtracking)       | `char[0]`, random input (all kinds)             |
| a word run reaching `from` counts as starting there (lookbehind edge) | `constructor[0]`, `label[0]`, `class-name[0]`   |
| `\\.` in `char` accepts U+2028 (escape / line-terminator rule)        | `char[0]`, random input (all kinds)             |
| `char`'s hex digits fold `A-F` in (case folding)                      | `char[0]`, random input (all kinds), corpus     |
| `constructor`'s `\s*` ASCII space/tab only (line-terminator rule)     | `constructor[0]`, random input (all kinds)      |
| `-.` tried before `->` (alternative order)                            | `operator[0]`, random input (all kinds), corpus |

All were caught on the first run.

An independent review planted six more, each caught by the suite as it stood: `char`'s octal
first digit widened to `[0-7]` (`char[0]`, random input), the word operators without the closing
`\b` (`operator[0]`, random input, corpus), `char`'s plain branch rejecting U+2028/U+2029
(`char[0]`, random input), the memoized char search skipping `q+2` after a failed quote
(`char[0]`, random input), `label`'s `(?=::)` weakened to one `:` (`label[0]`, random input,
corpus) and `=(?:==?|>)?` never taking a third `=` (`operator[0]`, random input, corpus). Its
fuzz (matcher level at every `from`, and token level, about 43k distinct inputs) found no
difference from Prism.

## Growth

`check-language`'s growth search: 1 of 673 inputs grows faster than 8x, `'"'` repeated (Prism's
own cascade, below). Runs on a loaded machine also flag a few units that take only a few ms at
16k, where the ratio is timer and garbage-collection noise: `''` (9.0x, 11 ms, in a review's
run), `=.` (8.2x, 5 ms) and `-.` (10.2x, 5 ms). Measured further all three are linear, as Prism
is (ours / Prism, ms):

| Unit | 16k        | 64k         | 256k         |
| ---- | ---------- | ----------- | ------------ |
| `''` | 4.6 / 4.6  | 20.4 / 13.1 | 138.7 / 84.2 |
| `=.` | 7.4 / 10.2 | 11.2 / 13.8 | 77.0 / 121.2 |
| `-.` | 7.3 / 1.5  | 9.0 / 12.5  | 52.5 / 50.4  |

Repeat units probed by hand (best of 2, ms, same process; Prism is the oracle's prismjs):

Prism superlinear, ours linear (clike's matchers: memoized string bodies, `nextBlockClose`; the
search for the next string and the next char is memoized per position, so runs of quotes that
open nothing are passed once). In `test/parity/reason.test.ts` as `growth` cases:

| Unit         | Ours 4k / 16k | Prism 4k / 16k |
| ------------ | ------------- | -------------- |
| `'\"`        | 3.3 / 9.8     | 6.5 / 116.5    |
| `"/*`        | 5.4 / 2.8     | 9.5 / 54.2     |
| `"//"` LF    | 6.0 / 7.3     | 6.4 / 48.9     |
| `//"` LF `"` | 1.8 / 5.7     | 6.6 / 34.8     |
| `/*"*/"`     | 0.8 / 5.0     | 2.4 / 18.7     |
| `"'a'`       | 0.5 / 2.3     | 0.2 / 0.9      |

Prism's own rematch cascades: a greedy match swallows tokens and the earlier greedy patterns are
tried again on what changed. The engine runs Prism's algorithm step for step, so these are
quadratic in both; the suite checks their tokens (no timing test). The six quote units are
Reason's own: `string` then `char`, both greedy, on alternating quotes (`'"'` repeated: the
strings `"''"` are found first, then each `'"'` char overlaps the next string and swallows it).
A profile (`"'` at 8k) shows the time in the engine (`matchGrammar`, garbage collection), not in
the matchers. The rest are clike's families, as in Processing and the other clike languages
(`"'/*/` puts a string and char opener before the block-comment family).

| Unit       | Ours 4k / 16k  | Prism 4k / 16k |
| ---------- | -------------- | -------------- |
| `'"'`      | 256.0 / 5079.3 | 1142.0 / 85178 |
| `"'`       | 294.6 / 6534.8 | 1612.4 / 41526 |
| `'"`       | 176.1 / 3471.8 | 869.3 / 38775  |
| `"''`      | 532.6 / 6191.8 | 4488.4 / 98255 |
| `''"`      | 130.4 / 2857.1 | 864.0 / 47783  |
| `'''"`     | 87.0 / 1711.2  | 505.3 / 28421  |
| `"/*/"`    | 35.8 / 753.1   | 91.5 / 2008.8  |
| `*/*"`     | 16.0 / 427.3   | 57.4 / 1061.1  |
| `/*/*"`    | 16.8 / 297.5   | 43.7 / 672.6   |
| `"'/*/`    | 17.1 / 263.2   | 51.9 / 562.4   |
| `'//*/` LF | 38.2 / 814.9   | 66.7 / 1384.2  |

The growth search's numbers for `'"'` (4k to 16k): ours 22.2x (4693 ms), Prism 43.5x (47699 ms);
a later run: ours 13.9x (2284 ms), Prism 49.4x (37745 ms).
Ours grows a little faster than 16x on the quote cascades (garbage collection of the engine's
token lists; `'''"` reached 20-29x across runs, the review's run 68 / 1985 ms); Prism grows
faster still (56x on `'''"` above). `"''`, `''"`, `'''"` and `"'/*/` came from the review and
were timed on a loaded machine (noisier); all eleven units are in the suite's `CASCADES` token
test.

Reason's own non-greedy patterns are linear: `A `, `A.`, `A::`, `a:: `, `a::b `, `List .`,
`a mod `, `x mod`, `'a`, `"\n`, `"a` LF `'`, `'\x4"` and mixed openers (`"'/*`, `'"//` LF,
`/*'"`, `'a'//` LF `"`, `"'a'"` LF) all grow ~4x or less (at most 8 ms at 16k characters).

## Speed

`check-language` (175 files, 1.03M characters): warm 47.7 ms ours, 34.5 ms Prism (ratio 1.38;
an earlier run: 1.51); cold 152.4 / 87.3 ms.

## Corpus

RosettaCode has no Reason solutions. The real Reason code is 136 `.re` files from GitHub
(`reason-react`, `reason-native`, `reason-apollo`, `reason-design-patterns`, …) plus Prism's
fixtures. This machine has only two distinct Reason files (nixpkgs' tests), so
`test/corpus/reason.txt` adds 29 OCaml files (`re`, `ocamlformat-lib`, `uuseg`, `astring`),
which share Reason's lexical structure (chars and `'a` type variables, constructors,
`Module.paths`, word operators).
