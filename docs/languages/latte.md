# latte

`src/languages/latte.ts`: prism-latte.js as Obsidian loads it. No other component changes the
`latte` grammar; the effective grammar (`scripts/dump-grammar.ts latte 3`) is prismjs 1.30.0's
file: `comment`, `latte-tag` (alias `important`), `delimiter` (alias `punctuation`) and `php`
(alias `language-php`, inside: PHP's grammar, `src/languages/php.ts`, tested in its own suite).
None is greedy. Prism knows Latte only as `latte`.

## How it tokenizes

prism-latte.js adds markup-templating's hooks (`docs/languages/markup-templating.md`): every Latte
tag its `lattePattern` finds becomes a placeholder (`___LATTE0___`), the code is tokenized as
markup, and each tag is put back as a `latte` token (alias `language-latte`) holding the tag
tokenized with the grammar. `definition.tokenize` does the same with markup-templating's
`buildPlaceholders` and `tokenizePlaceholders` (no shared file changed). Two things differ from
the other templating languages:

### Its own markup (`markupLatte`)

The hook sets `env.grammar` to `markupLatte`, a copy prism-latte.js makes with
`Prism.languages.extend('markup', {})` and then changes: `n-attr` is inserted before `attr-value`
in the copy's `tag.inside`. It lives in the component's closure, so `dump-grammar` doesn't show it;
`test/parity/latte.test.ts` runs the hook once to get it and registers it in its oracle instance as
`latte-markup`, so the suite compares its matchers too (`also`). Found by diffing it with
`Prism.languages.markup` (scratch script):

- The copy is markup as it is today: no component loaded after Latte changes markup, CSS,
  JavaScript or jsdoc (the copy holds its own copies of their grammars; the suite's "inside, Prism
  has markup's …" tests confirm each is alike). `markupLatte` reuses markup's pattern objects.
- The copy's `doctype > internal-subset` has the copy inside it (`clone` keeps the self
  reference), so `n-attr` also applies in a doctype's internal subset: `doctypeInside(markupLatte)`.
- `n-attr`'s `attr-value > php` is `Prism.languages.php` **as it was when Latte loaded**:
  prism-php-extras.js loads later (Obsidian's order: php 131, latte 153, phpdoc 201, php-extras 202) and its `insertBefore` replaces `Prism.languages.php` with a new object, updating only
  references reachable from `Prism.languages`. `markupLatte` isn't, so PHP in `n:` attribute values
  has no `this`, `global` or `scope` tokens (`$this` is a plain `variable` there, but a `keyword`
  in a `{…}` tag, whose `php` is the current PHP). phpdoc's `addSupport` ran on the old object
  before php-extras copied it, so `doc-comment` is the same in both. `phpBeforeExtras` is PHP's
  grammar without those three types (the same pattern objects). Planted bug 8 checks it.
- `n-attr > attr-value`'s `^=` has no alias; markup's own `^=` has `attr-equals`. The second
  punctuation pattern (`^(\s*)["']|["']$`) is markup's.

### The tag pattern (`latteTags`)

`\{\*[\s\S]*?\*\}|\{[^'"\s{}*](?:[^"'/{}]|\/(?![*/])|("|')(?:\\[\s\S]|(?!\1)[^\\])*\1|\/\*(?:[^*]|\*(?!\/))*\*\/)*\}`
with `g`.

- At each `{`: a comment to the first `*}` from two characters on (`{*}` is none, `{**}` is). An
  unclosed `{*` has no match at all (`*` can't start the other alternative).
- Otherwise one character that is no quote, space or brace (`{/`, `{=`, `{\` and `{$` start
  tags; `{ a}` doesn't), then parts up to `}`. Each part is fixed by its first character; a
  string's end is its first unescaped same quote (a backslash takes any character, line breaks
  included: planted bug 4); a `/*` comment's end is its first `*/`; giving a part back leaves a
  part's first character next, never `}`. So the first way through is the only one; a `{`, `//`,
  an unclosed string or comment, or the end means no tag at this `{`.
- The parts scan and the string bodies are memoized per position (for the code, in the matcher:
  the placeholder search runs outside a tokenize, where the text index doesn't exist), the next
  `*/` and `*}` are kept between calls (starts mostly grow).
- `test/parity/latte.test.ts` also compares `latteTags` with the regex itself, match after
  match, on 20,000 random texts.

## Prism quirks reproduced

- `comment` is `^\{\*[\s\S]*`: the whole tag when it starts with `{*` (only `{*…*}` tags do).
- `latte-tag`: `(^\{(?:\/(?=[a-z]))?)(?:[=_]|[a-z]\w*\b(?!\())`, `i`. After `{`, or `{/` when a
  letter follows, a `=` or `_` alone (`{_'Hello'}` → `_`, `{=$a}` → `=`), else the whole name
  unless `(` follows (`{test()}` has no tag name: its `test` is PHP's `function`). `{/_}` and
  `{/=}` have none (the `/` needs a letter after it, and without it a `/` is next). `i` without
  `u` folds ASCII only: `{K}` (Kelvin sign) and `{ſ}` have no tag name (planted bug 1).
- `delimiter`: `^\{\/?|\}$`, no `m`: `{` or `{/` at the start, `}` as the last character, on
  each fragment the earlier tokens leave (`{/if}` → `{/`, `latte-tag`, `}`).
- `php`: `\S(?:[\s\S]*\S)?` on what is left: from the first to the last non-space (JavaScript's
  `\s`: U+00A0, U+2028, U+FEFF … are spaces; planted bug 3). The same pattern in `n-attr`.
- `n-attr`: `n:[\w-]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s'">=]+))?`, no `\b` before it
  (`an:a` has one). An unclosed quoted value, or a `=` with nothing a value takes after it,
  leaves the name alone (planted bugs 5 and 6). A `{…}` in a value is a placeholder by then:
  `n:x={a}` gives `n:x=___LATTE0___`, and the tag is put back inside the n-attr's PHP.
- In Obsidian the markup-templating walk recurses once per placeholder in one markup string:
  somewhere between 4,000 and 10,000 tags in one string (`{a}` repeated to 32k characters)
  overflow Prism's stack (Prism throws; Obsidian then shows the block unhighlighted). Ours puts
  them back in a loop and gives the tokens Prism would with a deep enough stack.

## Planted bugs

Each bug was planted alone in a copy of `latte.ts`, `test/parity/latte.test.ts` run, and the file
restored from the copy (`cp`):

| Bug                                                                                         | Caught by                                                            |
| ------------------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| 1. `[a-z]` with `i` folds through `toLowerCase` (the Kelvin sign is a letter: case folding) | `latte-tag[0]`, random tokens (all suites)                           |
| 2. `{/` taken whenever no `(` follows (the lookahead `(?=[a-z])` loosened: lookbehind edge) | `latte-tag[0]`, random tokens                                        |
| 3. `php`'s trailing `\S` stops only at space, tab, CR, LF (line terminators, U+00A0)        | `php[0]`, `n-attr > attr-value > php[0]`, random tokens              |
| 4. tag pattern: a backslash in a string doesn't escape LF (escape rule)                     | the tag pattern test, random tokens (after adding pieces, see below) |
| 5. `n-attr`'s unquoted value may contain `=`                                                | `n-attr[0]`, tokens with other whitespace, long random tokens        |
| 6. `n-attr`: a value that fails drops the match (no backtracking to the name alone)         | `n-attr[0]`, random tokens                                           |
| 7. `{*` comment closed by a `*}` from one character on (`{*}` a comment)                    | tag pattern test, random tokens, real files                          |
| 8. `n-attr`'s PHP is today's PHP (with php-extras)                                          | random tokens, real files                                            |
| 9. `n-attr`'s `^=` keeps markup's `attr-equals` alias                                       | random tokens, real files                                            |
| 10. tag pattern: `//` doesn't end the parts                                                 | tag pattern test, random tokens, real files                          |

All but bug 4 were caught on the first run. Bug 4 survived: no piece had a backslash right
before a line break inside a tag's string. The pieces now have `{a '\` + LF, `{a "\` + LF,
`{a "\` + CRLF, `{a '\` + U+2028 and `\` + LF, which catch it.

An independent review planted 8 more, each alone. Caught: `latte-tag`'s `(?!\()` skipping spaces
and tabs first (`{test ()}`); the `*/` / `*}` search cache answering without the `from <= at`
bound (the worker ran out of memory as ends went backwards); an `n-attr` quoted value that may
not contain LF; the tag's first character `[^'"\s{}*]` rejecting ASCII spaces only; `n-attr`'s
`\s*` around `=` taking ASCII whitespace only; `markupLatte`'s doctype using markup's own (its
internal subset without `n-attr`). Two survived:

- `\` + CRLF in a tag's string taken as one 3-character escape. Equivalent: the LF that
  `\\[\s\S]` leaves is always taken next by `(?!\1)[^\\]`, so the string ends at the same place.
- A tag's `/*` comment searched for its `*/` from the `*` on (`/*/` closing itself). Not
  equivalent: `{a /*/}` became a tag, where Prism's `\/\*(?:[^*]|\*(?!\/))*\*\/` needs a separate
  `*/` and leaves plain text. No piece had a `/*/` with the tag's `}` before any later `*/`. The
  pieces now have `{a /*/}`, `{a /*/ b}`, `{/*/}` and `/*/`, and the plant fails 5 tests (tag
  pattern test, random tokens).

The reviewer's differential fuzz (50,000 inputs of edge pieces and mutated corpus slices) found
no difference.

## Growth

`scripts/growth.ts latte` (pieces, pairs and triples at ~4k and ~16k characters): no input grows
faster than 8x. By hand (repeat units at 4k and 16k characters, ms, best of three, a busy
machine; `{a}` and `{*}` at 128k and 512k, as Prism overflows from about 32k):

| Unit           | Ours 4k | Ours 16k | Prism 4k | Prism 16k |
| -------------- | ------- | -------- | -------- | --------- |
| `{a /*`        | 0.5     | 1.2      | 4.9      | 81.3      |
| `{*`           | 0.1     | 0.9      | 1.9      | 15.7      |
| `{a "/*`       | 0.4     | 1.5      | 5.0      | 80.9      |
| `{a "x" /*`    | 0.1     | 0.2      | 2.6      | 38.0      |
| `{{a}`         | 5.2     | 8.5      | 15.9     | 332.6     |
| `{a}{`         | 2.8     | 8.0      | 14.1     | 341.8     |
| `{*}`          | 1.0     | 6.0      | 3.6      | 68.3      |
| `<p n:a="`     | 6.9     | 25.4     | 4.1      | 69.7      |
| `<p n:a='"`    | 5.6     | 20.5     | 4.0      | 64.0      |
| `<p n:x={a}`   | 12.8    | 55.6     | 9.7      | 161.3     |
| `{a <<<E` + LF | 6.2     | 19.3     | 6.2      | 118.4     |
| `{a <?php`     | 7.9     | 33.6     | 6.9      | 135.7     |

`{a}` repeated: ours 52.5 ms at 128k, 234 ms at 512k (4.5x; allocation of 128k tokens); Prism
overflows. These units are in `test/parity/latte.test.ts`'s `growth` block (all pass). Prism's
growth comes from its tag regex searching to the end from every `{` (unclosed `/*`, `{*`), the
markup-templating walk (one recursion level and copy per placeholder) and markup's tag pattern.
Others checked by hand, linear in both: `{a "`, `{a '`, `{a //`, `{a {`, `{a '"`, `{a "'`,
`{a\`, `{a '\`, `{a "}`, `{a "{`, `{/a`, `{=`, `<script>{a "`, `<style>{a /*`, `<!--{a "`.

### Known quadratic inputs: PHP's rematch cascades inside one tag

Inside one long tag (`{a ` + unit × n + `}`) the `php` token is PHP's grammar, with PHP's known
rematch cascades between quote kinds (`docs/languages/php.md`, "Known quadratic inputs"):

| Unit (in one tag) | Ours 4k | Ours 16k | Prism 4k | Prism 16k |
| ----------------- | ------- | -------- | -------- | --------- |
| `"'"`             | 228     | 6,201    | 1,517    | 60,317    |
| ``"`"``           | 402     | 6,455    | 1,005    | 37,789    |
| ``'`'``           | 286     | 5,426    | 910      | 32,177    |
| `"'`              | 355     | 12,620   | 2,478    | 80,708    |
| `'"`              | 636     | 6,860    | 1,966    | 25,589    |
| ``"` ``           | 152     | 2,670    | 426      | 14,335    |
| `` `' ``          | 251     | 3,756    | 667      | 14,905    |
| `'''"`            | 164     | 3,944    | 698      | 24,802    |
| `"""'`            | 53      | 1,027    | 185      | 7,547     |
| `"$a'`            | 54      | 878      | 194      | 6,533     |
| `"?>'`            | 59      | 1,006    | 177      | 7,782     |

The rows after the first two are the independent review's measurements (another run). Prism is
superlinear on every one and slower than ours; ours is quadratic as the engine runs Prism's cascades
(the PHP suite's finding, nothing Latte adds). Other units in one tag are linear for us (`'"'`,
`"//"; `, `'/*'`, `#'`, `"#"`, `$a `, `/* " */`, `` `'` ``, `'#'`, `"/*"`, `<<<'A'` + LF, `'\'`,
`"{$a}"`, `a->b `, `n:a `, `#[a]`).

## Speed

`scripts/check-language.ts latte` (203 files, 780,884 characters, same process, alternating):
cold ours 186.2 ms, Prism 126.1 ms; warm ours 90.1 ms, Prism 68.6 ms (warm ratio 1.31).

Ours is slower than Prism on long runs of PHP variables (`$a ` repeated, in a tag or in plain
PHP alike: 64k characters, ours 67-77 ms, Prism 11 ms): PHP's matchers, not Latte's.

## For a reviewer

- The test registers `latte-markup` in its own oracle instance (each test file has its own) so
  that `also` can find Prism's `markupLatte`; nothing shared changed.
- `phpBeforeExtras` relies on php-extras being the only change to PHP after Latte loads (checked
  with the scratch diff: only `this`, `global`, `scope` differ). If Obsidian's load order
  changes, so does this.
- No Latte templates exist on this machine: `test/corpus/latte.txt` lists brace templates of
  other kinds (Svelte, Vue, Handlebars, Mustache, Jinja, Twig) and HTML with inline script and
  style. The real Latte code is the 150 GitHub files and Prism's 5 fixtures (RosettaCode has no
  Latte).
