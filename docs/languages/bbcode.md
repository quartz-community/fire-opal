# BBCode

`src/languages/bbcode.ts`, from `prism-bbcode.js` (alias `shortcode`; no other component changes
it, no hook). One top-level token type, `tag`, which isn't greedy; inside it `tag` (with
`punctuation`), `attr-value` (with two `punctuation` patterns), `punctuation` and `attr-name`.

## Prism quirks reproduced

- **A tag's name is all of the run after `[`** (`[^\s=\]]+`, which takes `[`, `/`, quotes and
  every other character but `\s`, `=` and `]`). `[/]` is a tag: `\/?` backs off and `/` is the
  name; inside, `^\[\/?[^\s=\]]+` does the same, so the inner `tag` and its punctuation are both
  `[/`. `[[a]` is one tag named `[a`.
- **Whitespace is JavaScript's `\s`**: U+00A0, U+2028, U+FEFF, … end names and unquoted values
  and separate attributes (`[a b=c]` is a tag with an attribute `b`).
- **Quoted values take everything up to the next quote of their kind**, line breaks included,
  and have no escapes: `[a="x\"]` is a tag whose value is `"x\"`.
- **No way back**: each part of the tag regex has one way to match (the runs stop at characters
  the next part can't start with), skipping the optional first `=value` after it matched never
  helps, and neither does giving back attributes (after one comes `\s` and a name character, not
  `\s*\]`). So a start either matches by taking as much as it can or not at all.
- **`^(\s*)["']|["']$`** (lookbehind) inside `attr-value`: runs on what follows the `=` token, so
  the opening quote after the spaces is a token, and the closing quote is the last character of
  the fragment that remains. A bare value (`=abc`) has neither.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`); all caught:

| Bug                                                        | Caught by                                                                                       |
| ---------------------------------------------------------- | ----------------------------------------------------------------------------------------------- |
| `\/?` doesn't give `/` back in `tag` (backtracking: `[/]`) | `tag[0]`, random input (all kinds), `shortcode`                                                 |
| the same in the inner `tag` (backtracking)                 | `tag[0] > tag[0]`, random input (all kinds), `shortcode`                                        |
| `^(\s*)["']` tried when `from` > 0 (lookbehind)            | `punctuation[1]`                                                                                |
| `^(\s*)` takes only one space (lookbehind edge)            | `punctuation[1]`, random input with other whitespace, long random input                         |
| a backslash escapes a quote in values (escape rule)        | first nothing (no backslash pieces); after adding them: `tag[0]`, `attr-value[0]`, random input |
| only ASCII whitespace ends a name (whitespace rule)        | every matcher using names, random input (all kinds), `shortcode`                                |
| U+2028 doesn't separate attributes (line-terminator rule)  | `tag[0]`, random input (all kinds), `shortcode`                                                 |

The first version of the `\/?` plant (name from after the `/`, but still accepted when empty)
was equivalent and survived; the one in the table requires the name.

## Growth

Prism's tag regex is tried at every `[` and its name and attribute loop scan to where they fail,
so a text without `]` is quadratic there. Ours is linear: every `[` inside a name run ends at the
same place and fails as the first did (the search jumps past the run), and the attribute loop
(`attributesEnd`) is memoized on the whole text (`located`): the pattern isn't greedy, each match
leaves the rest of the text as a new fragment.

| Unit (repeated) | 4k: ours / Prism | 16k: ours / Prism | 64k: ours / Prism |
| --------------- | ---------------- | ----------------- | ----------------- |
| `[`             | 0.0 / 61 ms      | 0.1 / 1,184 ms    | 0.4 / 10,368 ms   |
| `[a`            | 0.0 / 15 ms      | 0.1 / 261 ms      | 0.3 / 4,626 ms    |
| `[a b=c`        | 6.9 / 21 ms      | 21.6 / 389 ms     | 131 / 3,813 ms    |
| ` [x=y`         | 5.8 / 12 ms      | 19.3 / 186 ms     | 64 / 3,816 ms     |

All four are in `bbcode.test.ts`'s growth block. `[a b=c` costs about 1 µs a character: each
`[` in the list walks up to 64 attributes before `memoized` starts recording. Unclosed quotes
(`[a="`, `[a='"`, `[a b="c`) are linear in both (a quote's close is found by lookup).

`check-language`'s growth search reports some units of complete tags at 8x to 17x, at 5 to
15 ms, a different handful on each run (`[/][url=…]`, `[ ][/b]`, `[*][i][a b=c]`,
`[a b=c d=e]`, …; Prism's ratios on them range from 0.5x to 11x). Measured again at 64k, 256k and
1M characters, they grow about 4x per 4x for both: at the search's sizes the ratio is noise
(garbage collection of the many tokens).

| Unit (repeated) | 64k: ours / Prism | 256k: ours / Prism | 1M: ours / Prism |
| --------------- | ----------------- | ------------------ | ---------------- |
| `[*][i][a b=c]` | 27.5 / 20.0 ms    | 109 / 73 ms        | 554 / 320 ms     |
| `[a b=c d=e]`   | 17.9 / 13.8 ms    | 77 / 65 ms         | 292 / 191 ms     |
| `[ ][/b]`       | 20.5 / 25.0 ms    | 188 / 117 ms       | 711 / 430 ms     |

## Speed

`check-language` (151 files, 1.1M characters), last run: warm ours 30.8 ms, Prism 22.2 ms
(1.39x); cold ours 96.5 ms, Prism 42.6 ms (an earlier run: warm 1.28x). Every character of real
BBCode is in a tag or between tags, and a tag has four inner patterns: the time is in the
engine's token handling, not the matchers.

## Corpus

No RosettaCode language. 150 GitHub files (`test/corpus/github.json`: Steam workshop pages,
Nexus and Spigot descriptions, READMEs) and Prism's one fixture. No BBCode files on this machine
(`test/corpus/bbcode.txt` says where it looked).
