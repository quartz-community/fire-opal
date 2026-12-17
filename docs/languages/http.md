# HTTP

`src/languages/http.ts`, from `prism-http.js` (no other component changes it, no hook). Token
types in Obsidian's order: `request-line` (inside: `method`, `request-target`, `http-version`),
`response-status` (inside: `http-version`, `status-code`, `reason-phrase`), seven content-type
bodies (`application-javascript`, `application-json`, `application-xml`, `text-xml`,
`text-html`, `text-css`, `text-plain`), `header` (inside: four `header-value` patterns,
`header-name`, `punctuation`). No pattern is greedy, so there are no rematches: each pattern runs
on the text between earlier tokens.

## What Obsidian's load order makes of it

prism-http.js reads other languages when it loads: `Prism.languages.uri`, `.csp`, `.hpkp`,
`.hsts` for its insides, and `javascript`, `json`, `xml`, `html`, `css`, `plain` to decide which
content-type bodies exist. In Obsidian's bundle `http` loads after `markup`, `css`,
`javascript` and `csp`, but before `hpkp`, `hsts`, `json` and `uri`. So (from
`scripts/dump-grammar.ts http 3`):

- `request-target` (alias `url`) has **no inner grammar** (`uri` wasn't loaded yet).
- HPKP and HSTS header values keep their aliases (`hpkp languages-hpkp`, `hsts languages-hsts`)
  but have **no inner grammar**; only CSP values are tokenized (as `csp`).
- `application/json` bodies are **JavaScript** (`langs.json || langs.javascript`), not JSON.
- XML bodies use `xml` (our `xml`), HTML bodies markup, CSS bodies CSS, plain text bodies
  Prism's `plain` grammar (an empty grammar: one string inside the token). All seven body types
  exist.

## Prism quirks reproduced

- **A content type must be followed directly by a line break.** The body pattern is
  `(content-type:\s*TYPE(?:(?:\r\n?|\n)[\w-].*)*(?:\r(?:\n|(?!\n))|\n))[^ \t\w-][\s\S]*` (i):
  `Content-Type: application/json; charset=utf-8` has no body token; `text/cssx` doesn't either.
  Any header lines may follow the Content-Type line; then one line break (`\r\n`, `\r` or `\n`;
  U+2028 is none) and a character that is not a space, tab, `\w` or `-`. The body runs to the end
  of the fragment (`[\s\S]*`), across later requests and responses that aren't tokens yet.
- **Backtracking never changes a body match.** Fewer header lines leave a `[\w-]` after the final
  break, which the body's first character can't be; a header line's `.*` that gives back leaves
  no line break. So the walk over the header lines is deterministic, and its end from a position
  doesn't depend on where the walk started (memoized: `http-header-lines`).
- **Suffix types** `\w+/(?:[\w.-]+\+)+json(?![+\w.-])`: each `[\w.-]+` takes its whole run and
  needs a `+` after it (a shorter run is followed by a `[\w.-]`), so the parts are the `+`-ended
  runs; with fewer parts `json` would start a part followed by a `[\w.-]` or `+`. The alternative
  `application/json` is tried first, the suffix form after it at the same start
  (`application/json+json` is a suffix type).
- **`i` without `u`**: only ASCII letters fold. In the inner `header-value` patterns a
  `Public-Key-Pins` spelled with a Kelvin sign (U+212A) is not HPKP and `Content-Security-Policy`
  with a long s (U+017F) is not CSP. In whole texts this can't show: `header` needs `[\w-]+`
  before the `:` and takes neither character, so such a line is plain text. The matcher still
  folds ASCII only, as the regex does on any text.
- **`^` with `m`** at every line start, after `\r`, `\n`, U+2028 or U+2029: a header or request
  line can start after a U+2028. A request line's `\s` after the method and before `HTTP/` can be a
  line break (`GET\n/\nHTTP/1.1` is a request line). Header continuation lines need `\r\n`, `\r`
  or `\n` and then a space or a tab (not U+00A0) and something after it.
- **Inner patterns are anchored with `^` without `m`**: `method`, `request-target`, … only
  match at the start of their fragment; the lookbehind `(\s)` of `request-target`,
  `http-version`, `status-code` and `reason-phrase` takes any whitespace.
- `Public-Key-Pins-Report-Only:` takes the optional group; `Public-Key-Pins-Report:` is a
  generic header value.

## Planted bugs (recipe step 5)

Each planted alone (from a saved copy, restored with `cp`):

| Bug                                                                          | Caught by                                          |
| ---------------------------------------------------------------------------- | -------------------------------------------------- |
| the `content-type:` lookbehind may start one before `from` (lookbehind edge) | all seven body patterns                            |
| case folding with `toLowerCase` (folds U+212A onto `k`)                      | `header > header-value[1]`                         |
| `\r\n?` in a header line break always takes just `\r` (backtracking)         | the body patterns, `header[0]`, random input       |
| the final `\r(?:\n\|(?!\n))` always takes just `\r`                          | the body patterns, random input, real files        |
| a header continuation line may start with any `\s` (escape rule `[ \t]`)     | `header[0]`, random input (both kinds), real files |
| `request-target`'s lookbehind takes only a space, not `\s`                   | `request-line > request-target[0]`, random input   |
| `status-code`'s lookbehind takes any character up to U+0020                  | `response-status > status-code[0]`                 |
| the suffix lookahead `(?![+\w.-])` without `+`                               | not caught: equivalent (below)                     |
| the body's first character may be `-` (`[^ \t\w-]` without `-`)              | not caught: equivalent (below)                     |

The two survivors are equivalent: after TYPE the regex needs a line break, so a `+`, `\w`, `.`
or `-` after `json`/`xml` fails anyway; and a `[\w-]` after a line break is always taken by
another header-line iteration, so the body's first character can never be `\w` or `-`. Only the
space and tab exclusions matter (and they are caught).

A reviewer's later plants: two survived the first suite and are not equivalent; pieces now catch
them (`Content-Type: a.b/c+json\n`, `x-y/a+xml\n`, `/b+json\n`, `/+xml\n`; checked by
planting each again):

| Bug                                                           | Caught by                                                 |
| ------------------------------------------------------------- | --------------------------------------------------------- |
| the suffix form's main type `\w+` widened to `[\w.-]+`        | `application-json[0]`, `application-xml[0]`, random input |
| the suffix form's main type `\w+` may be empty (no `w === p`) | `application-json[0]`, random input                       |

Prism gives `Content-Type: a.b/c+json\n{}` and `Content-Type: /b+json\n{}` a header and then
plain text (no body); either plant gave them a JSON body. A third survivor of that review, the
`headerLinesEnd` memo recording a walk's own position instead of its end for the positions it
passes, is equivalent: an entry is only read after a walk from that fragment has failed, and a
walk from an intermediate position fails as well (a `[\w-]` line follows the last break); it
only changes the speed.

## Growth

No pattern of http's own is greedy, so http itself has no rematch cascade. Bodies inherit the
embedded language's: `application/json` and `application/javascript` bodies are JavaScript, and
JavaScript's rematch cascades are superlinear, in ours and in Prism (ms, ours / Prism; load
average about 7):

| Text                                                     | 4k         | 16k       | 64k      |
| -------------------------------------------------------- | ---------- | --------- | -------- |
| `Content-Type: application/json\n{` + `` `"' `` repeated | 109 / 1283 | 2708 / -  | -        |
| `Content-Type: application/json\n{` + `/*/*"a` repeated  | 28 / 41    | 164 / 608 | 4334 / - |
| `javascript` alone, `/*/*"a` repeated                    | 12 / 37    | 155 / 545 |          |

(the reviewer measured the first at 114 / 4,472 / 94,934 ms ours, 1,144 / 47,189 ms Prism at
4k / 16k / 64k). Ours is not slower than Prism on them, and the same text behaves the same in
standalone `javascript`: JavaScript's growth, not http's (the growth search's units are short,
so it does not reach these sizes).

`check-language`'s growth search, final run: 0 of 578 inputs grow faster than 8x.

Earlier runs, on a heavily loaded machine (load average 15 to 24), flagged a few inputs each
time (different ones), all at a few milliseconds at 4k -> 16k characters. Probed at larger sizes:

| Unit                                                        | ours 64k / 256k / 1M (ms) | Prism 64k / 256k (ms) |
| ----------------------------------------------------------- | ------------------------- | --------------------- |
| `content-security-POLICY:\t'none'`                          | 12.7 / 49 / 106           | 1.1 / 6.0             |
| `HTTP/1.1Content-Type: application/xml\n-`                  | 21 / 83 / 473             | 131 / 2321            |
| `Host: example.com\n`                                       | 11 / 56 / 276             | 6.1 / 38              |
| `Content-Type: application/json\r\n<p>x</p>`                | 49 / 191 / 906            | 12 / 73               |
| `xmlcontent-type:application/JSON\n` (before the fix below) | 24 / 101 / 738            | 197 / 3305            |
| `xmlcontent-type:application/JSON\n` (after)                | 11 / 27 / 107             | 96 / 1290             |
| `Content-Type: application/json\rPRI` (after)               | 5.3 / 23 / 114            | 82 / 1331             |
| `PATCHContent-Type: application/json+json\n` (after)        | 6.2 / 22 / 102            | 57 / 922              |

All grow about 4x to 5x for 4x the text. Prism is quadratic on the Content-Type ones (next
paragraph). `content-security-POLICY:\t'none'` is one header whose value is the whole text,
tokenized as CSP: linear, but our CSP is several times slower than Prism's on it (`csp` alone on
that value: 5.5 / 8.9 ms against Prism's 0.5 / 1.7 ms at 64k / 256k): csp.ts's speed, not
http's. `Content-Type: application/json\r\n<p>x</p>` is one JavaScript body (the whole text
after the first header): JavaScript's speed.

**Fixed**: the header-line walk was first memoized with `memoized`, which records and looks up
only after 64 steps. Every Content-Type header whose TYPE matches walks the header lines after it,
so in a long run of them each walk took 64 steps (a binary search each) before it reached the first
walk's result: linear, but 738 ms at 1M characters. `headerLinesEnd` now looks the memo up at
every line (it is only reached after a matching TYPE, so ordinary text never pays for it): 107 ms.

Prism is quadratic where every Content-Type header walks the header lines after it to the end of
the text (no body follows); ours memoizes that walk. Probed by hand with the first version (best
of 3, ms, ours / Prism):

| Unit                                               | 16k        | 64k        | ours 256k |
| -------------------------------------------------- | ---------- | ---------- | --------- |
| `content-type: text/css\n`                         | 3.7 / 11.1 | 16.7 / 149 | 76        |
| `Content-Type: text/css\nX: y\n`                   | 8.1 / 8.4  | 16.5 / 130 | 84        |
| `Content-Type: text/plain\r`                       | 7.9 / 8.3  | 17.9 / 118 | 79        |
| `Content-Type: a/b+json\nContent-Type: text/css\n` | 4.0 / 7.8  | 16.9 / 124 | 73        |
| `:::`                                              | 2.5 / 0.1  | 6.5 / 0.3  | 22        |
| `a: b\n c`                                         | 1.0 / 0.1  | 3.6 / 0.5  | 13        |
| `GET /x\n`                                         | 2.4 / 0.1  | 3.3 / 0.4  | 13        |

All of ours grow about 4x for 4x the text; those cases are in `test/parity/http.test.ts`
(`growth`). Also probed, all linear: request and status lines between Content-Type headers,
CRLF continuation lines, `content-type:` followed by long whitespace, suffix types with many `+`
parts, CSP and HSTS headers repeated, and bodies (CSS, HTML, JSON) running to the end of the
text (there the time is the embedded language's).

The first version searched each `:` with `nextOccurrence` for `content-type:`; on `:::` that
cost 24.5 ms at 64k (Prism 0.3 ms). A body match runs to its fragment's end, so each body
pattern scans a fragment once: it now uses `indexOf` and checks the `e` before the `:` first.

## Speed

`check-language` (final run): warm ours 54.4 ms, Prism 32.6 ms on 147 files, 1.17M characters
(1.67x; earlier runs 1.64x, 1.66x, 1.49x to 1.77x, and 2.28x once at load average 24). Most of the time is in
the embedded JavaScript, markup and CSS bodies; the line patterns skip lines by their first
character, and the body patterns check the `e` before each `:` before comparing
`content-type`.

## For a reviewer

- The real-code corpus has no RosettaCode solutions (RosettaCode has no HTTP); it is the 136
  GitHub files in `test/corpus/github.json`, 7 local `.http` files (nvim-treesitter's tests, a
  REST client file) and Prism's fixtures. Most GitHub files are REST-client `.http` files
  (`GET https://…` without `HTTP/1.1`, so no `request-line`). Files with each token type in
  Prism's output: `header` 79, `application-json` 50, `response-status` 15, `request-line` 11,
  `text-html` 10, `text-plain` 2, and none with `application-javascript`, `application-xml`,
  `text-xml` or `text-css` bodies: those rest on the fuzz pieces (each body pattern matched at
  least 1,000 times, and whole random texts with bodies of every type).
- `text-plain`'s inside is a fresh empty grammar (`plain` in http.ts), as Prism's `plain` is `{}`.
