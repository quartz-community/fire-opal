# lisp

`src/languages/lisp.ts`: prism-lisp.js as Obsidian loads it. No other component modifies it, and
it has no hook. The effective grammar (`scripts/dump-grammar.ts lisp 3`) is prismjs 1.30.0's
file. Prism knows it as `lisp`, `elisp`, `emacs` and `emacs-lisp` (one grammar object; the suite
compares all four names). It requires no other language. Greedy: `string`, `defun` and `lambda`.
No shared file changed apart from `registry.ts` (generated).

## The grammar's shape

prism-lisp.js's grammar refers to itself, and is built with a quirk that changes tokens, so
`lisp.ts` copies Prism's object graph (`scripts/dump-grammar.ts` and a walk of the objects agree):

- `lambda.inside.arguments` is the argument list grammar `arglist` (its marker forms' `varform`
  and `rest` are the language itself).
- `defun.inside.arguments` is `Prism.util.clone(arglist)`, made while `defun.inside.arguments`
  was still `null`. The deep clone copies the whole language reachable from it: inside a
  `defun`'s `&rest`/`&body`/`&optional`/`&aux`/`&key` forms, the language is that copy, whose
  `defun` has **no `arguments`** (so `(defun f (&optional (x (defun g (a) a))))` tokenizes the
  inner `(a)` as punctuation around plain text), and whose `lambda`'s argument list is the
  clone itself (with `sublist`).
- Only the clone has `sublist` (`arglist`, the original, without `sublist`).

## Prism quirks reproduced

- `heading` (`;;;.*`) and `comment` (`;.*`) aren't greedy: a `;` inside a string is a comment
  first, and the greedy string swallows it. `.*` stops at `\n`, `\r`, U+2028 and U+2029.
- `string` (`"(?:[^"\\]|\\.)*"`, greedy): a `\` before a line terminator (or at the end) fails
  the string, and the search moves to the next `"`. Every unit is forced, so the scan is
  memoized (`lisp-string`), and a string that fails at `f` fails for every `"` before `f` (they
  are escaped), so the search continues after `f`. Inside: `argument` `[-A-Z]+(?=[.,\s])` (a run
  matches whole or not at all: no run character passes the lookahead) and `` `SYMBOL' ``.
- A symbol is `(?!\d)[-+*/~!@$%^=<>{}\w]+`, ASCII only: no symbol character is whitespace,
  `(`, `)`, `'`, `&`, `:` or `#`, so wherever a pattern has something after a symbol, giving
  a character back never helps: symbols are taken whole. Where a symbol is searched for, a run
  that starts with digits has its symbol start at the first non-digit (`argument` in the argument
  list `(1ab)` is `ab`); where one must follow something, a digit there fails (`(defvar 1x)` is no
  `defvar`, `(1a` no `car`).
- `quoted-symbol` (`#?'SYMBOL`): the `#` belongs to the token only when it is at `from` or later.
- `splice` (`,@?SYMBOL`): `@` is a symbol character too, so `,@5` (where `@?` must give the `@`
  back) still ends where `,@` + symbol would: one rule, `,` + a symbol.
- `keyword`, `declare`, `interactive` (`(\()(?:…)(?=\s)` / `(?=[\s)])`): no word is another
  followed by an accepted character, so at most one alternative passes. `(let*` and `(let` both;
  `(lexical-let*`; `(letf`, `(cl-letf`. Case-sensitive.
- `boolean` and `number` (`([\s([])…(?=[\s)])`): the lookahead needs a character (`(t` at the
  end of a fragment is no boolean). `number`'s `\.\d*` and `\d+` can only give back digits or a
  `.`, which the lookahead refuses: one outcome.
- `defvar` (`(\()def(?:const|custom|group|var)\s+SYMBOL`): inside, `^def[a-z]+` and the first
  symbol.
- `defun` (greedy): `(?:cl-)?(?:defmacro|defun\*?)\s+SYMBOL\s+\(NESTED\)`. NESTED is
  `(?:[^()]|\((?:…\([^()]*\)…)\))*`: alternatives that start with different characters, so one
  way through: balanced groups at most six levels deep, counting the argument list's own `(`. A
  seventh level or an unclosed group fails the defun at that `(`. Inside: `^(?:cl-)?def\S+`,
  `arguments` (`(\()NESTED(?=\))`), `function` (`(^\s)SYMBOL`: `^` without `m`, so only a
  single whitespace character right at the start of the fragment after the keyword: `(defun  f`
  with two spaces has no function token), `[()]`.
- `lambda` (greedy): `(\()lambda\s+\(\s*(?:&?SYMBOL(?:\s+&?SYMBOL)*\s*)?\)`: symbols separated
  by whitespace only, so the only way through is every symbol, then `)` after any whitespace;
  `(lambda (a 1b)` is none.
- Argument lists: `&(?:body|rest)\s+\S+(?:\s+\S+)*` (and `aux|optional`, `key`) run from the
  marker to the last non-whitespace character of the fragment (`keys`' optional
  `\s+&allow-other-keys` can never follow that). `\s+` takes all whitespace, so the marker needs
  a non-whitespace character after it (`&rest` followed only by spaces is no `rest-vars`).
  `varform` (`\(SYMBOL\s+(?=\S)NESTED\)`) is the same depth-limited group with a symbol and
  whitespace first; `argument` (`(^|[\s(])SYMBOL`) has `^` without `m`.
- `punctuation`: `['`,]?\(`or`[)\[\]]`, and the cons dot `(\s)\.(?=\s)`.

## Planted bugs

Each bug was planted alone in a copy of `lisp.ts`, the suite (`test/parity/lisp.test.ts`) run,
and the file restored from the copy (`cp`, compared with `cmp`):

| Bug                                                                              | Caught by                                                                                      |
| -------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| splice: `,@` not backtracking to `@` as the symbol's start (`,@5`; backtracking) | `splice[0]` (and inside), random tokens, real files                                            |
| quoted-symbol: a `#` before `from` taken (lookbehind edge)                       | `quoted-symbol[0]` (and inside)                                                                |
| punctuation: cons dot's whitespace allowed before `from` (lookbehind edge)       | `punctuation[1]` (and inside)                                                                  |
| string: `\` before U+2028/U+2029 taken as an escape (escape / line terminators)  | survived at first; after adding `"a\⏎b"` pieces with U+2028, U+2029, `\r`: `string[0]`, tokens |
| comment: `.*` stopping only at `\n` (line terminators)                           | `comment[0]` (and inside), random tokens                                                       |
| groups allowed seven levels deep instead of six                                  | `defun[0]`, `arguments`, `varform`, `sublist`, random tokens                                   |
| marker forms: `&rest` matched with only whitespace after it                      | `other-marker-vars[0]`, `keys[0]`, random tokens                                               |

While the group scan still had a table (see "Growth"), a table bug (parents' depth not updated)
was caught by the random-token tests too.

## Growth

The growth search (`scripts/growth.ts`, via `check-language`) is noisy on this machine (a load
of 20 to 40 on 16 cores throughout). Its runs: 2 of 587 inputs flagged (9.8x, 12.4x), then 0 of
595, then (at a load of 42) 12 of 595, all between 8.0x and 14.7x at 6 to 8 ms,
with Prism's ratios alike on most (`)(setq a 1)` ours 8.8x, Prism 10.1x). Rechecked by hand,
every flagged input is linear at larger sizes: from 256k to 1M characters ``a(defun f` `` 6.7x
(but 1.6x from 64k to 256k), `(defgroup grp nil):keyword` 4.0x, `(defvar     foo)\⏎` 3.6x,
`(\⏎(defgroup grp nil)` 4.1x, `)(setq a 1)` 3.6x, `        (if t 1 2)&body (x y)` 4.9x (and
4.1x from 1M to 4M). From 64k to 256k even `x ` alone grows 6.2x here (cache and collector
effects), so ratios at a few milliseconds say little. None of these units has a scan that could
repeat: no unclosed string or group (the `(defun` in ``a(defun f` `` fails at the backtick).

The final run flagged one input, at 10.8x and 5 ms (Prism 1.8x, 3 ms): an unclosed string, then
a `defun` with a docstring and `(interactive "p")`, repeated (the quotes pair up across the
units). By hand: 2.1x from 16k to 64k (ours 9 ms, Prism 7 ms), 1.2x from 64k to 256k, 5.4x from
256k to 1M (174 ms): linear.

Probed by hand: units mixing string, comment and group openers, unclosed strings, defuns and
lambdas, groups nested past six levels, defuns and lambdas swallowing strings and booleans, an
unclosed defun or lambda after thousands of lambdas that cause rematches. Tokens compared with
Prism's at 1, 2, 3, 7 and 300 repetitions: all identical. Times in ms (Prism one run at 64k,
ours from source via tsx, best of three):

| Unit                                   | Prism 4k / 16k / 64k | Ours 4k / 16k / 64k |
| -------------------------------------- | -------------------- | ------------------- |
| `"\`                                   | 7.1 / 106.7 / 1770.3 | 1.7 / 1.2 / 4.9     |
| `";"`                                  | 3.0 / 32.3 / 693.1   | 9.5 / 5.0 / 44.1    |
| `;"⏎"`                                 | 1.1 / 5.5 / 68.6     | 2.2 / 5.7 / 44.7    |
| `(lambda (t) x)`                       | 4.4 / 11.0 / 170.9   | 3.8 / 4.3 / 35.9    |
| `(defun f ((a) "`                      | 4.7 / 8.0 / 5.9      | 4.9 / 6.6 / 6.8     |
| `(lambda (x) "`                        | 0.5 / 2.0 / 11.5     | 3.1 / 4.9 / 8.2     |
| `(defun f (a (b (c (d (e (f (g)))))))` | 0.5 / 1.3 / 10.5     | 0.9 / 3.4 / 10.1    |
| `((((((((`                             | 0.4 / 1.7 / 13.1     | 1.1 / 5.0 / 19.2    |

Ours from 256k to 1M characters: `";"` 3.7x (735 ms), `;"⏎"` 4.2x (899 ms), `(lambda (t) x)`
4.5x (708 ms). Prism's quadratic cases are rematch cascades: a string swallows the comment that
starts inside it and the comment is matched again to the line's end (ours looks it up:
`nextLineEnd`), unclosed strings whose `"`s are escaped each scan to the end (ours: memo and skip),
and each `lambda` that swallows the boolean in `(t)` sends the patterns before it over the text
again. All of these are in `test/parity/lisp.test.ts` (`growth`). No input stays quadratic.

The group scan (`groupClose`, for `defun`, `arguments`, `sublist`, `varform`) is not memoized.
It stops at the seventh unclosed `(`, so the scans from all `(`s pass each character about six
times at most. A table of every `(`'s closing `)` and depth, built once per text, was written
and measured: no faster on the corpus (warm ratio 1.51/1.75 with, 1.59/1.64 without, two runs
each) nor on any probe (an unclosed defun with 16k-character argument list after 9,000 rematch
causing lambdas: linear either way), so it was removed.

## Speed

From `check-language` (351 corpus files, 864k characters), the final run (under a load of about
40): warm ours 175.3 ms, Prism 122.6 ms (1.43x); cold ours 529.9 ms, Prism 354.5 ms. Earlier runs
at a lower load: warm 48.6 / 34.3 ms (1.42x), 57.3 / 38.3 ms (1.49x).

## For a reviewer

- The cloned-language structure (above) is the subtle part: a `defun` inside a marker form of a
  `defun`'s argument list has no `arguments` token in Prism. The suite walks our grammar and
  Prism's side by side and compares every pattern at every level, so a difference in the shape
  shows as a missing or extra pattern.
- Corpus: RosettaCode's Common Lisp (1,274 solutions, 255 used), Prism's fixtures, and 80 local
  files in `test/corpus/lisp.txt`: Common Lisp from nixpkgs (`lisp-modules/import`), gpgme and
  libgpg-error bindings, gettext, and Emacs Lisp for the `elisp`/`emacs` aliases (Erlang's,
  CMake's, clang's, Vim's, OCaml tools' and nixpkgs' `.el` files, and 40 packages from the
  local Emacs configuration under `~/.config/emacs/straight`, one file per package). The
  `~/.config` files are skipped on machines without them. `test/corpus/github.json` lists no
  Lisp files, so GitHub contributes nothing.
