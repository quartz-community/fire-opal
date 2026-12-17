# jsonp

`src/languages/jsonp.ts`: prism-jsonp.js as Obsidian loads it. It extends JSON
(`Prism.languages.extend("json", ...)`), replacing `punctuation` (`/[{}[\]();,.]/`: JSON's set
plus `(`, `)`, `;` and `.`) and inserting `function` before it. No other component modifies it,
and it has no hook. The effective grammar (`scripts/dump-grammar.ts jsonp 3`) is prismjs
1.30.0's file:

```
property[0]    /(^|[^\\])"(?:\\.|[^\\"\r\n])*"(?=\s*:)/  greedy, lookbehind
string[0]      /(^|[^\\])"(?:\\.|[^\\"\r\n])*"(?!\s*:)/  greedy, lookbehind
comment[0]     /\/\/.*|\/\*[\s\S]*?(?:\*\/|$)/           greedy
number[0]      /-?\b\d+(?:\.\d+)?(?:e[+-]?\d+)?\b/i
function[0]    /(?!\s)[_$a-zA-Z\xA0-￿](?:(?!\s)[$\w\xA0-￿])*(?=\s*\()/
punctuation[0] /[{}[\]();,.]/
operator[0]    /:/
boolean[0]     /\b(?:false|true)\b/
null[0]        /\bnull\b/  alias keyword
```

## Reused from JSON

`property`, `string`, `comment`, `number`, `operator`, `boolean` and `null` are JSON's patterns
(`extend` copies them), so `jsonp.ts` uses JSON's pattern objects (`json.property`, …) as they
are. No pattern has an `inside` grammar. No other file changed apart from `registry.ts`
(generated); `json.ts` needed no export. The suite compares each of these matchers with its
regex again here (all pass).

## Prism quirks reproduced

- **`function`** (not greedy): a name before `\s*\(`. It has no `\b` or lookbehind, so it may
  start inside a word: `1a(` gives `a` (a digit can't start a name, but can continue one),
  `a.b(` gives `b`. The loop takes the whole run of name characters, and giving back never helps
  (the character after a shorter run is a name character: neither a space nor `(`), so every
  start inside one run ends where the run ends; the run's first character that can start a name
  decides for the whole run, and a run that fails is skipped whole.
- `(?!\s)` excludes U+00A0, U+3000, U+FEFF and other `\s` characters at or above U+00A0 from
  names, and `\s*` before `(` takes them, and line breaks (`fn` LF `(` and `fn` U+2028 `(` are
  functions). Surrogate halves are name characters (`\xA0-￿` without `u`), and so are U+FFFE and
  U+FFFF, the top of the class (`￿(` is a function).
- `.`, `(`, `)` and `;` are punctuation (JSON's grammar has none of them).
- JSON's rematch cascade (`/*/*"a` repeated, AGENTS.md "Known cases") comes along with JSON's
  patterns; see "Growth".

## Planted bugs

Each bug was planted alone in a copy of `jsonp.ts`, the suite (`test/parity/jsonp.test.ts`) run,
and the file restored from the copy (`cp`). All were caught:

| Bug                                                                                             | Caught by                                                    |
| ----------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| backtracking / start choice: a run's first name character starts it, digits too (`1a(` as `1a`) | `function[0]`, random tokens (plain, other whitespace, long) |
| `(?!\s)` dropped in the loop: U+00A0 and other spaces above U+00A0 taken as name characters     | `function[0]`, random tokens (all three)                     |
| line terminators: only space and tab allowed between the name and `(` (no `\s*`)                | `function[0]`, random tokens (all three)                     |
| character-class edge: `$` not accepted as a name character                                      | `function[0]`, random tokens (all three), real files         |
| `.` dropped from punctuation                                                                    | (review) caught                                              |
| punctuation ordered before `function` (the lookahead fails at a fragment's end)                 | (review) caught                                              |
| class top edge: U+FFFF not a name character                                                     | `function[0]`, random tokens (all three)                     |
| `function` made greedy (`é1(` swallows the number)                                              | (review) caught                                              |
| surrogate halves (U+D800 to U+DFFF) not name characters                                         | (review) caught                                              |
| a name directly after `.` rejected (`a.b(` loses `b`)                                           | (review) caught                                              |

The U+FFFF plant first survived (the pieces reached only the lower edge, U+00A0 and the spaces
above it); the pieces `￿`, `￿(` and `a￾(` were added for it, and the suite now fails on it.

## Growth

The growth search (`scripts/check-language.ts jsonp`) reported 0 of 471 inputs above 8x.

Probed by hand (ms, best of three, built package, Prism at up to 16k only):

| Unit repeated   | Ours 16k / 64k / 256k / 1M | Prism 4k / 16k |
| --------------- | -------------------------- | -------------- |
| `a`             | 0.8 / 0.9 / 3.5 / 12.6     | 27.7 / 396     |
| `é`             | 0.5 / 1.0 / 3.9 / 15.8     | 29.0 / 457     |
| `1a`            | 0.3 / 1.1 / 4.3 / 16.2     | 13.5 / 201     |
| `1 a `          | 3.1 / 5.6 / 31 / 141       | — / 2.7        |
| `"x" a b `      | 2.3 / 2.9 / 12.7 / 70      | — / 1.9        |
| `a/*"`          | 1.1 / 1.4 / 8.3 / 47       | — / 0.5        |
| `"a"` U+00A0`b` | 1.1 / 6.5 / 18.7 / 97      | — / 1.3        |
| `x` U+3000      | 1.1 / 1.6 / 6.4 / 25.7     | — / 0.1        |

`a`, `é` and `1a`: Prism's `function` retries a long name from every character (no `(` after
it), quadratic in Prism; ours skips a failed run whole. These four rows are in
`test/parity/jsonp.test.ts` (`growth`).

Also linear in both at 4k / 16k: `"//"; `, `a(`, `a (`, `a.b(`, `"a("`, `"\\`, `/*"`, `"/*`,
`"a":`, `a/*(`, `"k":fn(`, `fn(/*`, `fn("`, `"x"a(`, `//a(` LF, `a` LF, `"a":b("/*"`.

Quadratic in both: JSON's rematch cascade (greedy comment swallowing a string that ends inside
the next unit, and so on):

| Unit repeated | Ours 4k / 16k / 64k | Prism 4k / 16k |
| ------------- | ------------------- | -------------- |
| `/*/*"a`      | 5.5 / 81 / 1294     | 166 / 9906     |
| `/*/*"a(`     | 3.8 / 59 / 936      | 124 / 7117     |
| `/*"*/`       | 26 / 424 / 7146     | 644 / 39468    |
| `/*"/*`       | 8.2 / 130 / 2379    | 209 / 13254    |
| `/*//"`       | 8.4 / 128 / 2146    | 212 / 13240    |
| `x/*/*"a`     | 5.4 / 79 / 1300     | 108 / 6858     |

The last four rows were measured by the review. Prism is worse than quadratic here (49x to 63x
per 4x), ours quadratic and 25x to 120x faster; `/*"*/` is the worst (7.1 s at 64k). The tokens of
all six units are checked in the test file at 1, 2, 3, 5, 7, 50 and 300 repeats (no timing test).

## Speed

`scripts/check-language.ts jsonp` (166 files, 5.7M characters, most of it JSON payloads):
`{"coldMs":{"ours":263.9,"prism":655.7},"warmMs":{"ours":192.2,"prism":637},"warmRatio":0.3}`.

## For a reviewer

- Real JSONP is thin. RosettaCode has no JSONP; GitHub gave 100 `.jsonp` files (99 distinct, a
  third from three repositories), Prism has two fixtures. This machine has no `.jsonp` files and
  almost no data wrapped in a call: `test/corpus/jsonp.txt` lists the few found (Haddock's
  `Search.setIndex({...})` search index, a RequireJS `require.config({...})`, a
  `MathJax.Hub.Config({...})`) and 60 varied JSON files (JSONP's payload; JSON is JSONP without
  the call), so the corpus exercises JSON's patterns far more than `function`. `function` and the
  new punctuation are covered by the pieces.
- JSON's greedy matchers (`json.ts`: `afterStartOrAt` and `comment`) find `"` and `/` with
  `indexOf`, not `nextOccurrence`; left as they are (shared code, and growth at up to 1M
  characters stayed linear on the probes above).
