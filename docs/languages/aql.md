# AQL

`src/languages/aql.ts`, from `prism-aql.js` (ArangoDB Query Language; no other component changes
it, no hook). Token types in Obsidian's order: `comment`, `property`, `string`, `identifier`
(the three greedy ones), `variable`, `keyword` (five patterns), `function`, `boolean`, `range`
(alias `operator`), `number` (three patterns), `operator`, `punctuation`.

## Prism quirks reproduced

- **Quoted text** (`property`'s quoted name, `string`, `identifier`): one body rule,
  `(?:(?!Q)[^\\\r\n]|\\.)*Q`. Only `\r` and `\n` end it: U+2028 and U+2029 stay inside, but a
  backslash before any line terminator (U+2028 too) or at the end of the text ends the scan
  without a match. Giving back never finds another closing quote, so the first stop decides.
  `´` (U+00B4) and `` ` `` quote identifiers; `property` takes all four quotes.
- **`property`**: the lookbehind is `[{,]\s*`, so the token starts after the spaces; a name
  starting with a digit is no property (`{1a: …}`), and `\s*:` may cross line breaks.
- **Keywords** fold ASCII case only (`/i` without `u`). `CURRENT`, `NEW` and `OLD` have no `i`
  flag: upper case only. `KEEP`, `PRUNE`, `SEARCH`, `TO` (any case) and `CURRENT`/`NEW`/`OLD`
  need a character before them that isn't `\w`, `.` or `[` (or the fragment's start), and no
  `\b`: `éto` gives a `to` keyword (`é` is no `\w`). The keyword list (`IN` before `INBOUND`)
  amounts to a whole-word lookup, as every entry is `\w` only and ends at `\b`.
- **`WITH COUNT INTO`**: only `COUNT` is the token (the `WITH\s+` is the lookbehind), and
  `INTO` needs `\b` after it.
- **`OPTIONS`** needs `\s*{` after it (no `\b` needed: `{` and spaces aren't `\w`).
- **`function`**: any word not starting with a digit before `\s*(`, keywords included where the
  keyword patterns didn't take them first. Searched by the `(`s, walking back over spaces and
  the word.
- **Numbers**: `0b`/`0x` prefixes need no `\b` after. The three number patterns run one after
  the other on the fragments left between tokens, where `\b` holds at a fragment's start: `0b12`
  is `0b1` and then `2`, a number of its own; `007` is three numbers (`0` alone, then each
  fragment's `0` and `7`). `1.` stays `1` (`1.e5`: `1`, `.`, plain `e5`), `.5` needs no word
  character before the `.`, and the exponent's sign needs a digit after it.
- **`**`** and longer runs of `*` are one operator; a single `&` or `|` is nothing.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                                       | Caught by                                                |
| ------------------------------------------------------------------------- | -------------------------------------------------------- |
| a number takes a `.` with no digit after it (backtracking)                | `number[2]`, random input (all three kinds)              |
| `KEEP`/`CURRENT`… lookbehind character allowed at `from - 1` (lookbehind) | `keyword[2]`, `keyword[3]`                               |
| a backslash escapes U+2028 (escape / line-terminator rule)                | `string[0]`, random input (all three kinds)              |
| `CURRENT`/`NEW`/`OLD` folded to any case (case folding)                   | `keyword[3]`, random input (all three kinds), real files |
| `\r` doesn't end a quoted text (line-terminator rule)                     | `string[0]`, random input (all three kinds)              |
| a property name may start with a digit                                    | `property[0]`, random input (all three kinds)            |

The lookbehind plant shows only in the matcher test: in a tokenize, a non-greedy pattern runs on
its fragment from 0.

## Growth

The quoted-text scan is memoized per quote kind on the whole text (`aql-quoted-<code>`): with
every later quote escaped (`"\` repeated), each opener scanned to the end of the line. Without
the memo, ours (CPU ms at 4k / 16k / 64k characters) was 70 / 654 / 7,470 for `"\`; with it
3.7 / 12.4 / 49.8, Prism 14.6 / 199.8 / 3,143.6 (`´\`: ours 2.9 / 11.2 / 49.2, Prism 13.7 /
258.3 / 3,590.6).

Prism's rematch cascades where ours is linear (a string, identifier or property swallowing the
comment that starts inside it), ms at 4k / 16k / 64k:

| Unit          | Ours             | Prism                |
| ------------- | ---------------- | -------------------- |
| `"//"; `      | 6.6 / 6.0 / 33.8 | 12.6 / 39.6 / 556.8  |
| `"/*" `       | 6.7 / 5.1 / 32.5 | 6.9 / 20.3 / 284.8   |
| `'/*'*/`      | 2.3 / 6.2 / 33.1 | 2.3 / 26.2 / 379.1   |
| `{"//":`      | 2.9 / 7.4 / 34.9 | 1.8 / 18.7 / 231.7   |
| `,"/*":`      | 1.4 / 5.6 / 25.7 | 1.9 / 21.5 / 316.3   |
| `´//´`        | 1.2 / 4.3 / 19.7 | 5.9 / 86.7 / 1,376.7 |
| `` `/*` */ `` | 1.2 / 5.1 / 30.9 | 3.4 / 41.2 / 628.9   |

These, and the escaped-quote units, are the growth cases in `test/parity/aql.test.ts`.

**Quadratic in both (recorded, not fixed)**: a string and an identifier whose quotes alternate
on one line. `"´"´` repeated: `string` takes `"´"`, then `identifier` finds `´"´`, which
starts in the gap and ends inside the next string; the greedy match breaks that string, its
remaining `"` is rematched as a string that breaks the next one, and so on to the end of the line:
one cascade over the rest of the line per identifier. Ours replays Prism's cascade (the tokens
must be the same), so it is quadratic; Prism is worse (each step of its cascade rescans):

| Unit               | Ours 1k / 4k / 16k     | Prism 1k / 4k / 16k    |
| ------------------ | ---------------------- | ---------------------- |
| `"´"´`             | 6.7\* / 198.7 / 3,770  | 9.7\* / 622.7 / 29,607 |
| `"´` / `´"`        | 6.7 / 112.2 (4k)       | 9.7 / 319.3 (4k)       |
| `'´'´`, `` "`"` `` | 6.4 / 106.9 (4k)       | 8.5 / 307.5 (4k)       |
| `´,"´":`           | 11.6 / 104.7 / 1,509.5 | 5.8 / 56.1 / 795.6     |
| `{"´":´`           | — / 79.0 / 1,414.8     | — / 48.7 / 813.4       |

(\* `"´` at 1k.) The property variant (`´,"´":`: an identifier breaks a quoted property name,
whose rest is matched again) is quadratic in both, ours about 2x Prism's time: a profile puts
most of it in the engine's rematch handling (`matchGrammar`), not in AQL's matchers. A line break
ends each cascade (`"´"´\n` is linear). No growth case for these (ours isn't linear).

Other units probed, linear in both: `,"\`, `{'\`, `/*`, `@@`, `,a`, `{ x`, `(`, `WITH COUNT`,
`/*"*/"`, `',"'":`, `´,´":`, `"´" `. The growth search's REVIEW lines on a loaded machine (load
average 20 to 30; e.g. `´` 8.4x, `, options[TO` 15.9x, `PRUNE{"k" : ` 9.1x at 5 to 7 ms)
measured linear by hand (CPU ms at 16k / 64k / 256k: `´` 30.0 / 25.3 / 126.6, `, options[TO`
6.0 / 9.3 / 40.2, `PRUNE{"k" : ` 19.2 / 20.2 / 87.4, `In,´k´:GRAPH` 4.1 / 15.5 / 77.6). The final run's one
REVIEW, `        WITH` (10.1x at 9 ms), is linear too: 25.2 / 8.2 / 29.4 / 143.3 at 16k / 64k /
256k / 1M (Prism 4.1 / 3.1 at 16k / 64k).

## Speed

`check-language` (109 files, 218,508 characters), final run (load average 19):
cold 131.5 / 61.5 ms, warm ours 22.9 ms / Prism 16.3 ms (ratio 1.4). The first version (a word
scan with a sliced, lower-cased string per word for each of the word patterns) was at 1.8.

The word patterns (`keyword`, `boolean`, `OPTIONS`, `WITH COUNT`) look only at word starts with a
first letter they can match (`OPTIONS` and `WITH` by `indexOf` of both cases), the decimal number
skips whole words, and `function` is searched by its `(`.

## For a reviewer

- RosettaCode has no AQL, and this machine has no `.aql` files (searched `/nix/store`, `/usr`,
  `~`), so there is no `test/corpus/aql.txt`. The corpus is 100 GitHub files (antlr's grammar
  examples, uber/aresdb, arangodb's own repositories) and Prism's 9 fixtures.
- The alternating-quote cascades above are quadratic in ours; they need a line with hundreds of
  alternating `"` and `´`/`` ` `` quotes to matter (4k characters: 0.2 s, Prism 0.6 s).
