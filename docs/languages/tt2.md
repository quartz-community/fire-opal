# tt2

`src/languages/tt2.ts`: prism-tt2.js (Template Toolkit 2) as Obsidian loads it. No other component
changes it; the effective grammar (`scripts/dump-grammar.ts tt2 3`) is prismjs 1.30.0's file:
`Prism.languages.extend('clike', …)` with `comment`, `keyword` and `punctuation` replaced,
`operator` and `variable` before `number`, `delimiter` before `keyword`, the two string types
before clike's `string`, which is then deleted. Order: `comment`, `single-quoted-string`,
`double-quoted-string`, `class-name`, `delimiter`, `keyword`, `boolean`, `function`, `operator`,
`variable`, `number`, `punctuation`. Only the two string types are greedy; `comment` is **not**
(the extend replaces clike's greedy comment objects). `class-name`, `boolean`, `function` and
`number` are clike's grammar objects (the suite checks Prism's copies are alike: `inside, Prism
has clike's class-name[0]`). Prism has no other name for tt2.

## Hooks and the tag pattern

prism-tt2.js adds markup-templating's hooks (`docs/languages/markup-templating.md`) for `tt2`:
every match of `\[%[\s\S]+?%\]` (`g`) becomes `___TT2<i>___`, the code is tokenized as markup and
each tag is put back as a `tt2` token (alias `language-tt2`) tokenized with this grammar.
`tt2Tags`: the first `[%` from `from` on, and the first `%]` that starts at least three characters
after it (`+?` takes one character first: `[%]` and `[%%]` are no tags, `[%%%]` is; the close
can't share the opener's `%`). If that `[%` has no close, no later one has (its close would come
later still), so the matcher stops: a run of unclosed `[%` costs one scan, not one per opener
(Prism's regex scans to the end from each one).

## Prism quirks reproduced

- `comment` (`#.*|\[%#[\s\S]*?%\]`, not greedy): every `#` starts a match, so the first `#` at
  `from` or later decides; only a `[%` right before it (at `from` or later) can start earlier,
  and it does if a `%]` follows the `#` (`[%#%]` is a comment). Inside a tag a `#` comment takes
  the rest of the line, the closing `%]` included (`[% x # c %]`: no `delimiter` at the end).
  `.` stops at U+2028/U+2029 too (`nextLineEnd`).
- Strings (`'[^\\']*(?:\\[\s\S][^\\']*)*'`, greedy, and the same with `"`): a backslash takes any
  character, a line break included, and strings span lines. Unclosed: no match, and then no
  later quote of that kind matches either (each later quote is escaped or passed by the same
  scan), so the matcher returns at once. Body scans are memoized per quote kind (`tt2-sq`,
  `tt2-dq`); quotes are found with `nextOccurrence`.
- `variable` inside double-quoted strings (`\$(?:[a-z]\w*(?:\.(?:\d+|\$?[a-z]\w*))*)`, `i`):
  nothing follows the loop, so every iteration is taken whole as long as one fits (`"$a.1x"`
  gives `$a.1`, `"$a.$1"` gives `$a`).
- `delimiter` (`^(?:\[%|%%)-?|-?%\]$`, no `m`): `^` is the start of the fragment, which is new
  after each token, so `[%%%]` gives `[%` and then `%%` (the second fragment starts with `%%`).
  `$` is the end of the tag text only (no `m`): with a `#` comment before it there is none.
- `operator` (`=[>=]?|!=?|<=?|>=?|&&|\|\|?|\b(?:and|not|or)\b`): a lone `&` is nothing; `|||`
  is `||` then `|`; `and`/`not`/`or` only as whole words (`order`, `nota`, `_or` aren't).
- `variable` (`\b[a-z]\w*(?:\s*\.\s*(?:\d+|\$?[a-z]\w*))*\b`, `i`): the first word that starts
  with an ASCII letter, then the chain. Backtracking: an iteration whose digits run into a word
  character (`a.1x`) has no `\b` after it, and nothing it gives back makes one, so the chain
  ends before that iteration (`a.1x` gives `a`, `a.b.1x` gives `a.b`). Spaces around the dots
  are any `\s` (U+00A0, U+2028, line breaks).
- `i` without `u`: `[a-z]` and `\w` are ASCII only; `ſ` (U+017F) and `K` (U+212A) don't fold to
  `s`/`k` (pieces cover both).
- Keywords are upper case only (`\b(?:BLOCK|…)\b`, no `i`): `if`/`end` are variables.

## Planted bugs

Each planted one at a time (from a copy of the file), each caught by `test/parity/tt2.test.ts`:

1. Backtracking: `variable`'s chain keeps an iteration whose digits run into a word character →
   `variable[0]` and the token tests fail.
2. Start edge: `comment` accepts a `[%` before `from` (`h - 2 >= 0`) → `comment[0]` fails.
3. End edge: `delimiter` takes `-%]` even when the `-` is before `from` → `delimiter[0]` fails.
4. Escape rule: a backslash no longer escapes a `\n` in strings → both string matchers and the
   token tests fail.
5. Case folding: `[a-z]` with `i` also accepting U+017F and U+212A (as with `u`) → survived at
   first; caught after adding `ſ`/`K` pieces (`variable[0]`, the string `variable[0]`).
6. Line terminators: `#.*` stopping only at `\n` → `comment[0]` and the token tests fail.

## Growth

`scripts/growth.ts tt2 8 400`: 0 of 676 inputs grow faster than 8x. Linear where Prism is
quadratic (in `test/parity/tt2.test.ts`, `growth`), 4k → 16k characters, ms:

| unit (repeated)                | ours      | Prism      |
| ------------------------------ | --------- | ---------- |
| `[%#` (comment tags, no close) | 0.1 → 0.1 | 1.1 → 16.2 |
| `[%[%` (tag opens, no close)   | 0.1 → 0.1 | 0.9 → 13.9 |
| `[% '`                         | 0.1 → 0.1 | 0.5 → 6.6  |
| `[% "`                         | 0.0 → 0.0 | 0.4 → 6.6  |
| `[%# " %]`                     | 0.8 → 3.3 | 2.4 → 26.0 |

**Known quadratic, as in Prism** (hand probes, not found by the growth search): inside one long
tag, a repeated mix of the two quote kinds. The two string patterns are greedy and swallow each
other's tokens, so every match starts a rematch cascade of the other over the rest of the tag:
Prism's own algorithm, which the engine runs too (the tokens are checked at 1,500 characters in
`rematch cascades between the two quote kinds in one tag`). `[% ` + unit repeated + ` %]`, ms:

| unit   | 4k: ours / Prism | 16k: ours / Prism |
| ------ | ---------------- | ----------------- |
| `"'`   | 141 / 249        | 1,815 / 3,836     |
| `'"`   | 125 / 263        | 2,466 / 3,341     |
| `"a'b` | 39 / 67          | 386 / 781         |

Other mixes probed (string opener then `#`, `#` then a quote, `[%#'`, `"a\\"`, `a . `, `a .1x `,
`"$a."`, `'"'`) are linear for us.

## Corpus and speed

No Template Toolkit files exist on this machine (searched `/nix/store`, `/usr/share` and `~` for
`*.tt`, `*.tt2`, `*.tmpl` and for `[% END`; the `*.tt` files under Ruby's bundler are Thor/ERB
templates), RosettaCode has no TT2 and `test/corpus/github.json` lists none, so the corpus is
Prism's 7 fixtures (`corpus` gate: REVIEW). The pieces carry real-looking tags (`FOREACH`,
`INCLUDE`, `WRAPPER`, filters, `TRY`/`CATCH`, interpolated strings) in markup.

Speed (`scripts/check-language.ts tt2`, the 7 fixtures):
`{"language":"tt2","files":7,"chars":1501,"coldMs":{"ours":3.4,"prism":4},"warmMs":{"ours":0.4,"prism":0.6},"warmRatio":0.68}`.

## For a reviewer

- The real-file corpus is thin (Prism's fixtures only); parity rests mostly on the random and
  long-random inputs.
- The quote-mix cascade above is quadratic for us as for Prism (ours about half Prism's time).
