# XQuery

`src/languages/xquery.ts`, from `prism-xquery.js` (`require: markup`; no other component changes
it). Prism builds it with `Prism.languages.extend('markup', …)`: a deep copy of markup as it is
when XQuery loads (with `style`, `script` and the `style`/`on…` special attributes), then
XQuery's own token types after markup's. It then replaces the tag pattern and the tag's
`attr-value` (values may hold `{…}` expressions, which are XQuery again), and has an
after-tokenize hook (only for `env.language === "xquery"`).

Token types in Obsidian's order: `comment`, `prolog`, `doctype`, `style`, `script`, `cdata`,
`tag`, `entity` (markup's), `xquery-comment` (alias `comment`), `string`, `extension` (alias
`symbol`), `variable`, `axis` (alias `operator`), `keyword-operator` (alias `operator`),
`keyword`, `function`, `xquery-element` (alias `tag`), `xquery-attribute` (alias `attr-name`),
`builtin`, `number`, `operator` (two patterns), `punctuation`. Greedy: markup's first six,
`tag`, `xquery-comment` and `string`.

Markup's grammar objects are reused where Prism's copy is the same (`comment`, `prolog`,
`style`, `script`, `cdata`, `entity`, and inside the tag `tag`, `special-attr`, `punctuation`,
`attr-name`; the suite checks each against markup's). Our own: `doctype` (its internal subset is
XQuery, not markup), `tag` and its `attr-value`.

## Prism quirks reproduced

- **Tags** `<\/?(?!\d)[^\s>\/=$<%]+(?:\s+[^\s>\/=]+(?:=(?:("|')(?:\\[\s\S]|BR|(?!\1)[^\\])*\1|[^\s'">=]+))?)*\s*\/?>`
  with `BR` = `\{(?!\{)(?:\{(?:\{[^{}]*\}|[^{}])*\}|[^{}])+\}`. Names, spaces and unquoted values
  are forced (a shorter one is followed by a character nothing after it accepts), so the only
  backtracking is inside quoted values: at a `{` that starts a `BR`, the regex takes the braces
  first and, when the rest of the tag fails, the `{` as a plain character. A `BR` may hold the
  quote (`b="{"}"` is one value), while the plain path closes on that quote. A `\` escapes
  anything, the quote too; a `\` as the value's last character fails it. Ours searches the
  regex's choices depth-first, in its order, remembering each state's result (a position in a
  `"` or `'` body, or the rest of the tag from a position: both lead to the same result wherever
  they are reached from), so it gives the regex's first success in linear time. **Prism is
  exponential there**: `<a b="` + `{x}` × n + `"` with no `>` takes 3 ms at n = 16, 42 ms at 20,
  438 ms at 24 (each `{x}` doubles the paths); ours is under 3 ms for any n.
- **Attribute values inside the tag** (`attr-value`): the same value pattern after `=`, without
  the rest of the tag: the first closing quote in the regex's order. Their `punctuation` is
  `^="|"$` only (no `'`): `='x'` has no punctuation tokens. `expression` (alias
  `language-xquery`) is the first `{` that starts a `BR`: three levels deep at most, no `{` right
  after the first `{`, and not empty (`{}` and `{{x}}` are none; in `{{x}}` the inner `{x}` is).
- **Strings** `(["'])(?:\1\1|(?!\1)[\s\S])*\1`: a doubled quote stays in the string, so the body
  reads runs of its quote: an odd run closes it at the run's last quote (`"a"""` is one string).
  Unclosed (every run to the end of the text even), the regex gives back the last pair and closes
  on its first quote: the string ends just before the text's last quote (`"a""` gives `"a"`).
  No quote of its kind after it: none. Strings span lines.
- **Comments** `\(:[\s\S]*?:\)`: `(:)` doesn't close itself (`(::)` does), and comments don't
  nest (the first `:)` closes).
- **Extensions** `\(#.+?#\)`: at least one character, then the first `#)`, on one line (`.` stops
  at `\n`, `\r`, U+2028, U+2029): `(#)#)` is one, `(##)` is none.
- **Axes** `(^|[^-])(?:…)(?=::)`: no `\b` before (`myself::` has `self`), only `-` refused before
  (`x-child::` none); `ancestor-or-self::` is one axis, `-self::` none.
- **Word lists** (`keyword-operator`, `keyword`, `builtin`): `(^|[^:-])\b(?:…)\b(?=$|[^:-])`:
  case-sensitive; not after or before `:` or `-` (`let:`, `-for`, `for-` none); multi-word
  alternatives with exactly one space (`order by`, `instance of`, `empty greatest`); the first
  alternative in the regex's order whose end fits wins (`order by` before `order`; `order byx`
  is `order`). `xs:` types are builtins (`xs:IDREFS`, `xs:untypedAtomic`).
- **Functions** `[\w-]+(?::[\w-]+)*(?=\s*\()`: only the whole name can be followed by `\s*\(`
  (`a::b(` gives `b`); spaces and line breaks before `(` allowed. `xquery-element`/`-attribute`
  need `element`/`attribute` (no `\b`: `myelement x`) and at least one space before the name.
- **Numbers** `\b\d+(?:\.\d+)?(?:E[+-]?\d+)?`: upper-case `E` only, `\b` only before (`.5` gives
  `5`, `a1` none).
- **Operators**: `-` only between two whitespace characters (`(\s)-(?=\s)`, any `\s`, U+00A0 too).
- **The hook** (prism-xquery.js's `walkTokens`): between an opening tag and its closing tag (by
  name: a closing tag of another name closes nothing), outside `{…}`, every token but
  `comment`s (markup's `<!-- -->`; `(: :)` is `xquery-comment` and is converted) becomes text,
  merged with the text around it into one `plain-text` token, or a plain string when it is all
  whitespace (`\s`, U+00A0 and U+2028 too). A `{` punctuation opens an expression unless the next
  token is a `{` punctuation or the previous item is the plain text `{` (`{{` stays text). Token
  contents are walked with a fresh state (a tag inside an attribute's expression). Prism splices
  the array for every merge; ours builds it in one pass (a converted token never changes the
  state, so each merges into the output's last item), as JSX's hook does.

## Planted bugs (recipe step 5)

Each planted alone in a copy of `xquery.ts` (restored with `cp`), suite run each time:

| Bug                                                                                  | Caught by                                                   |
| ------------------------------------------------------------------------------------ | ----------------------------------------------------------- |
| tag value: the `{` as a plain character tried before the braces (backtracking order) | `tag > attr-value[0]`, random input (all three), real files |
| word lists: a lookbehind character at `from` accepted (`p >= from`, lookbehind edge) | `keyword-operator[0]`, `keyword[0]`, `builtin[0]`           |
| tag value: `\` escapes nothing (skips one character: escape rule)                    | `tag[0]`, `tag > attr-value[0]`, random input (all three)   |
| extension: only `\n` ends the line (line-terminator rule)                            | `extension[0]`, random input with other whitespace          |
| hook: whitespace-only text tested with ASCII whitespace only                         | random input (all three)                                    |
| string: an unclosed string ends after the last quote instead of before it            | `string[0]`, random input (all three)                       |
| hook: `{` after the plain text `{` opens an expression (the `{{` rule)               | random input (all three), real files                        |

## Growth

`check-language`'s growth search, first run: 1 of 753 inputs over 8x, `empty least<a b="{$x}">` (ours 9.4x,
26 ms; Prism 2.6x, 8 ms). Measured again on the built package it is linear (best of 5, ms: 4k
1.2, 16k 5.2, 64k 27; 256k 227 through tsx): JIT warm-up at 4k. It is a `growth` case now.
The final run: 0 of 753.

Rematch cascades probed by hand (units mixing greedy openers: strings, comments, prologs,
doctypes, tags with and without `>`, braces in values), ms, best of 3 (ours / Prism):

| Unit          | 4k        | 16k         |
| ------------- | --------- | ----------- |
| `"<a `        | 1.1 / 8.1 | 4.1 / 138   |
| `<a "`        | 1.0 / 8.9 | 4.6 / 163   |
| `(#`          | 1.2 / 4.4 | 3.4 / 39.8  |
| `<?"`         | 1.1 / 1.7 | 5.2 / 25.4  |
| `"(:`         | 7.4 / 3.6 | 6.1 / 26.7  |
| `(:"`         | 0.9 / 4.0 | 6.1 / 36.2  |
| `<style>"`    | 5.8 / 6.1 | 12.5 / 68.5 |
| `<!DOCTYPE "` | 3.3 / 6.8 | 8.1 / 82.4  |
| `<a b="{"}`   | 2.1 / 0.6 | 10.0 / 2.4  |

Prism is quadratic on most of these (each failed tag, prolog, doctype or extension scans to the
end again from the next opener); ours is linear on all (the tag's states and the string bodies
are memoized per text, one memo per quote kind; openers are found by `nextOccurrence`). Eight of
them are `growth` cases in `xquery.test.ts`. Also probed, linear for both: `'(:`, `"'`, `'"''`,
`<a b="`, `<!--"`, `"<!--`, `(:<!--`, `"<?`, `<a b='{"}'`, `""a`, `"""'`, `''"`,
`<![CDATA["`, `<a b="{x}"`, `"{x}<a b="`, `<a b="{x}`, `(# `, `$`, `a::`, `f `, `<p>`,
`<p>{`, `element `, `<a b="{x}{`, `'(:"`, `"(:` + `\n`.

Some of these are slower than Prism at a constant factor (`""a` 10.2 / 3.6 ms at 16k, `<a b="{"}`
10 / 2.4 ms, `f ` 3.2 / 0.3 ms): per-match overhead (memo lookups) on inputs made of nothing but
one construct; linear up to 256k.

## Speed

From `check-language` (160 corpus files, 1,233,483 characters):
`warmMs {"ours":184.3,"prism":140.6}`, ratio 1.31; cold 319.4 against 219.9 ms (an earlier run:
warm 194.2 against 140.8, ratio 1.38). Within 2x of Prism warm.

## For a reviewer

- The corpus is RosettaCode's 25 XQuery solutions, the 120 GitHub files already listed in
  `test/corpus/github.json` and Prism's 15 fixtures. No XQuery sources exist on this machine,
  so `test/corpus/xquery.txt` lists none.
- The tag's depth-first search (`search` in `xquery.ts`) is the part to read: its correctness
  rests on the argument above that everything but a quoted value's `{` is forced, and that a
  state's result doesn't depend on how it was reached (positions only grow along a path, so the
  search has no cycles).
- The hook is ported only for the language name `xquery` (Prism checks `env.language`; XQuery
  has no aliases).
